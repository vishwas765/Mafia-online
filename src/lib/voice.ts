"use client";
/**
 * The voice room: every phone connects straight to every other phone (WebRTC, audio only).
 * The game server only passes connection messages along and decides, per pair of players, who
 * may be heard (Room.canHear). Both ends enforce it: the speaker stops sending, the listener mutes
 * what it shouldn't hear, so a changed phone can't overhear the mafia at night.
 *
 * Reliability rules (see HANDOFF.md, "voice reliability"):
 * - One join attempt at a time, each with an acknowledgement timeout and bounded retries. Leave,
 *   kick or another tab taking over cancels everything, including a microphone still being opened.
 * - On a lost game connection all media stops at once; we rejoin only after the seat is back and
 *   a fresh game state has arrived.
 * - A watchdog reconciles who should be connected with the links we have, rebuilds dead or silent
 *   links with backoff (one caller per pair), re-attaches a microphone that the phone cut off, and
 *   retries playback the browser blocked. It never restarts a link just because someone is quiet.
 * - Sender changes are serialised and confirmed. If stopping our audio to someone fails, that link
 *   is closed at once so private audio can't leak.
 */
import type { GameSocket } from "./client";
import type { PlayerView, VoiceSignal } from "@/game/types";

type Ice = RTCIceServer[];
interface Peer {
  id: string;
  epoch: number; // their voice session this link belongs to
  cid: string;
  born: number;
  connectedAt: number | null;
  downSince: number | null;
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
  stream: MediaStream | null;
  pending: RTCIceCandidateInit[];
  analyser: AnalyserNode | null;
  /** what the rules want, and what the sender actually carries */
  wantSend: boolean;
  sending: MediaStreamTrack | null;
  sendQueue: Promise<void>;
  recv: boolean;
  broken: boolean;
  /** inbound bytes at the last stall check, and how many checks in a row showed no growth */
  lastBytes: number;
  flat: number;
}

export type VoiceStatus = "off" | "starting" | "connecting" | "on" | "reconnecting" | "denied" | "error";

export interface VoiceSnapshot {
  status: VoiceStatus;
  muted: boolean;
  deafened: boolean;
  speaking: Set<string>; // player ids talking right now (me included); always empty at night
  error: string | null;
  /** the browser refused to play sound until the person taps */
  playBlocked: boolean;
  /** players we should hear or reach but have no working link to right now */
  recovering: number;
  /** our microphone is unavailable or paused by the phone; we are still in the call and listening */
  micProblem: string | null;
}

const rid = () => Math.random().toString(36).slice(2, 10);
const ACK_MS = 5000;
const JOIN_TRIES = 6;
const CONNECT_LIMIT_MS = 12000;
const DOWN_LIMIT_MS = 6000;
const EARLY_ICE_MAX = 40;
const EARLY_ICE_KEYS = 20;
const REPAIR_AFTER_MS = 5000;
const STALL_CHECKS = 3; // x 4 s with no inbound bytes on a link we may hear

/**
 * Keep the voice room light on phones: mono Opus, small bitrate, in-band error correction and
 * DTX, so a phone sends almost nothing while its player is quiet. Safe to apply twice.
 */
export function lightOpus(sdp: string) {
  const line = sdp.match(/a=rtpmap:(\d+) opus\/48000(?:\/\d+)?[^\r\n]*/i);
  if (!line) return sdp;
  const pt = line[1];
  const want = ["minptime=10", "useinbandfec=1", "usedtx=1", "stereo=0", "sprop-stereo=0", "maxaveragebitrate=24000"];
  const ours = /^(minptime|useinbandfec|usedtx|stereo|sprop-stereo|maxaveragebitrate)=/;
  const fmtp = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  if (fmtp.test(sdp)) {
    return sdp.replace(fmtp, (_l, params: string) => {
      const keep = params.split(";").map((x) => x.trim()).filter((x) => x && !ours.test(x));
      return `a=fmtp:${pt} ${[...keep, ...want].join(";")}`;
    });
  }
  // add the fmtp line right after the whole rtpmap line (keeping "/2" and anything else on it)
  const nl = sdp.includes("\r\n") ? "\r\n" : "\n";
  return sdp.replace(line[0], `${line[0]}${nl}a=fmtp:${pt} ${want.join(";")}`);
}

function micText(error: "denied" | "none") {
  return error === "denied"
    ? "Microphone blocked. Allow the microphone for this site in your browser settings, then try again."
    : "No microphone found on this device.";
}

async function capBitrate(pc: RTCPeerConnection) {
  for (const s of pc.getSenders()) {
    try {
      const p = s.getParameters();
      if (!p.encodings?.length) continue;
      p.encodings[0].maxBitrate = 24000;
      await s.setParameters(p);
    } catch {
      /* not every browser allows it; the SDP limit still applies */
    }
  }
}

export class VoiceClient {
  private socket: GameSocket;
  private meId = "";
  private myEpoch: number | null = null;
  private ice: Ice = [];
  private local: MediaStream | null = null;
  private peers = new Map<string, Peer>();
  private view: PlayerView | null = null;
  private applied: PlayerView | null = null;
  private ctx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private listeners = new Set<(s: VoiceSnapshot) => void>();
  private box: HTMLDivElement | null = null;
  /** bumps on every start/stop/rejoin: anything async from an older attempt is ignored */
  private seq = 0;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  /** after a lost connection: rejoin once a fresh game state shows our seat again */
  private awaitingSeat = false;
  private earlyIce = new Map<string, { at: number; list: RTCIceCandidateInit[] }>();
  private backoff = new Map<string, { tries: number; next: number }>();
  private reacquiring = false;
  /** after an admission: has a game state shown us in voice with that epoch yet? */
  private confirmed = false;
  private admittedAt = 0;
  private missingSince = new Map<string, number>();
  private lastRepair = new Map<string, number>();
  private tick = 0;
  private micMutedSince: number | null = null;
  /** a small ring of recent events for diagnosis (no audio, no SDP, no addresses) */
  private events: { t: number; e: string }[] = [];
  snap: VoiceSnapshot = { status: "off", muted: false, deafened: false, speaking: new Set(), error: null, playBlocked: false, recovering: 0, micProblem: null };

  constructor(socket: GameSocket) {
    this.socket = socket;
    socket.on("voice:signal", this.onSignal);
    socket.on("connect", this.onConnect);
    socket.on("disconnect", this.onDisconnectReason);
    socket.on("kicked", this.onKicked);
    socket.on("voice:ended", this.onEndedElsewhere);
    socket.on("bot:say", this.onBotSay);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisible);
  }

  /* ---------------- public ---------------- */

  subscribe(fn: (s: VoiceSnapshot) => void) {
    this.listeners.add(fn);
    fn(this.snap);
    return () => void this.listeners.delete(fn);
  }

  /** Called on every game state: opens and closes links and applies who-hears-whom. */
  update(view: PlayerView) {
    this.view = view;
    this.meId = view.me.id;
    if (this.awaitingSeat && this.snap.status === "reconnecting") {
      this.awaitingSeat = false;
      void this.join(this.seq);
      return;
    }
    if (view === this.applied) return; // several components pass the same state
    this.applied = view;
    if (this.snap.status !== "on") return;
    const mine = view.players.find((p) => p.id === this.meId)?.voice;
    if (mine && mine.epoch === this.myEpoch) this.confirmed = true;
    else {
      // A state from before our admission doesn't list us yet: that is not a drop. Only once a
      // state has confirmed this admission does our absence mean the server lost us.
      if (this.confirmed && !mine) this.rejoinNow();
      return;
    }
    this.reconcile();
    this.applyRules();
  }

  async start() {
    if (this.snap.status !== "off" && this.snap.status !== "denied" && this.snap.status !== "error") return;
    const seq = ++this.seq;
    this.set({ status: "starting", error: null });
    const mic = await this.openMic();
    if (seq !== this.seq) {
      if ("stream" in mic) mic.stream.getTracks().forEach((t) => t.stop()); // Leave was pressed while the mic was opening
      return;
    }
    if (!("stream" in mic)) {
      this.set({ status: mic.error === "denied" ? "denied" : "error", error: micText(mic.error) });
      return;
    }
    this.useLocal(mic.stream);
    try {
      this.ctx ??= new AudioContext();
      void this.ctx.resume().catch(() => {});
      this.localAnalyser = this.analyse(this.local!);
    } catch {
      this.ctx = null;
    }
    this.box ??= Object.assign(document.createElement("div"), { hidden: true });
    if (!this.box.isConnected) document.body.appendChild(this.box);
    this.set({ status: "connecting" });
    await this.join(seq);
  }

  stop(reason: string | null = null) {
    const epoch = this.myEpoch;
    const wasJoining = this.snap.status === "connecting";
    this.seq++;
    this.clearTimers();
    this.awaitingSeat = false;
    this.note(`stop ${reason ?? ""}`);
    if (this.socket.connected && (epoch !== null || wasJoining)) this.socket.emit("voice:leave", epoch !== null ? { epoch } : {});
    this.myEpoch = null;
    for (const id of [...this.peers.keys()]) this.close(id);
    this.earlyIce.clear();
    this.backoff.clear();
    this.stopMedia();
    this.missingSince.clear();
    this.micMutedSince = null;
    this.set({ status: reason ? "error" : "off", error: reason, speaking: new Set(), playBlocked: false, recovering: 0, micProblem: null });
  }

  setMuted(muted: boolean) {
    this.local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.set({ muted });
    if (this.snap.status === "on") this.socket.emit("voice:mute", { muted });
  }

  setDeafened(deafened: boolean) {
    this.set({ deafened });
    if (deafened) for (const id of [...this.botClips.keys()]) this.endBotClip(id);
    this.applyRules();
  }

  /** The person tapped "Tap to hear": browsers only start sound after a tap. */
  resumePlayback() {
    void this.ctx?.resume().catch(() => {});
    let blocked = false;
    for (const p of this.peers.values()) {
      if (!p.recv || !p.audio.srcObject) continue;
      p.audio.play().catch(() => (blocked = true));
    }
    setTimeout(() => this.set({ playBlocked: blocked }), 200);
  }

  destroy() {
    this.stop();
    this.socket.off("voice:signal", this.onSignal);
    this.socket.off("connect", this.onConnect);
    this.socket.off("disconnect", this.onDisconnectReason);
    this.socket.off("kicked", this.onKicked);
    this.socket.off("voice:ended", this.onEndedElsewhere);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.box?.remove();
  }

  /** Test-only view of the links (no audio, no addresses). Wired up only in test builds. */
  debug() {
    return [...this.peers.values()].map((p) => ({
      id: p.id, born: p.born, me: this.meId, conn: p.pc.connectionState, ice: p.pc.iceConnectionState,
      sig: p.pc.signalingState, send: p.wantSend, sending: !!p.sending, recv: p.recv, playing: !p.audio.paused,
    }));
  }
  /** Who the server says is in voice, as this phone last heard it. */
  debugMembers() {
    return (this.view?.players ?? []).filter((p) => p.voice && !p.bot).map((p) => ({ id: p.id, name: p.name, epoch: p.voice!.epoch }));
  }
  debugEvents() {
    return this.events.slice();
  }
  async debugStats() {
    const out: { id: string; bytes: number; samples: number; sent: number; playing: boolean; level: number; muted: boolean }[] = [];
    for (const p of this.peers.values()) {
      let bytes = 0, samples = 0, sent = 0, level = 0;
      (await p.pc.getStats()).forEach((r) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          bytes += r.bytesReceived ?? 0;
          samples += r.totalSamplesReceived ?? 0;
          level = Math.max(level, r.audioLevel ?? 0);
        }
        if (r.type === "outbound-rtp" && r.kind === "audio") sent += r.bytesSent ?? 0;
      });
      out.push({ id: p.id, bytes, samples, sent, playing: !p.audio.paused && !!p.audio.srcObject, level, muted: p.audio.muted });
    }
    return out;
  }

  /* ---------------- joining ---------------- */

  /** Opens the mic. Returns an outcome; the caller decides what it means for its own attempt. */
  private async openMic(): Promise<{ stream: MediaStream } | { error: "denied" | "none" }> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      return { stream };
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      return { error: denied ? "denied" : "none" };
    }
  }

  private useLocal(stream: MediaStream) {
    this.local?.getTracks().forEach((t) => t.stop());
    this.local = stream;
    const track = stream.getAudioTracks()[0];
    if (track) {
      track.enabled = !this.snap.muted;
      // the phone can cut the mic (a call, screen lock, a Bluetooth switch): pick it up again
      track.addEventListener("ended", () => {
        this.note("mic ended");
        void this.reacquireMic();
      });
      // or pause it while the track stays live (an incoming call): wait, then try a fresh one
      track.addEventListener("mute", () => {
        this.micMutedSince ??= Date.now();
        this.note("mic paused by device");
      });
      track.addEventListener("unmute", () => {
        this.micMutedSince = null;
        if (this.snap.micProblem) this.set({ micProblem: null });
      });
    }
  }

  /** One join sequence: acknowledgement timeout, bounded retries, cancelled by any newer attempt. */
  private async join(seq: number) {
    for (let attempt = 0; attempt < JOIN_TRIES; attempt++) {
      if (seq !== this.seq) return;
      if (!this.socket.connected) {
        this.awaitingSeat = true; // the connect handler picks it up
        this.set({ status: "reconnecting" });
        return;
      }
      const r = await new Promise<{ ok: boolean; epoch?: number; iceServers?: Ice } | null>((resolve) => {
        this.socket.timeout(ACK_MS).emit("voice:join", {}, (err: Error | null, res: { ok: boolean; epoch?: number; iceServers?: Ice }) =>
          resolve(err ? null : res)
        );
      });
      if (seq !== this.seq) {
        // an old attempt landed after Leave or a newer join: leave exactly that admission
        if (r?.ok && typeof r.epoch === "number") this.socket.emit("voice:leave", { epoch: r.epoch });
        return;
      }
      if (r?.ok && typeof r.epoch === "number") {
        this.myEpoch = r.epoch;
        this.confirmed = false;
        this.admittedAt = Date.now();
        this.note(`joined ${r.epoch}`);
        this.ice = r.iceServers ?? [];
        this.socket.emit("voice:mute", { muted: this.snap.muted });
        this.set({ status: "on", error: null });
        this.meterTimer ??= setInterval(this.meter, 160);
        this.watchTimer ??= setInterval(this.watch, 2000);
        this.applied = null;
        if (this.view) this.update(this.view);
        return;
      }
      await this.sleep(Math.min(4000, 600 * 2 ** attempt) + Math.random() * 300, seq);
    }
    if (seq === this.seq) this.stop("Couldn't join the voice room. Tap Join to try again.");
  }

  private rejoinNow() {
    this.note("rejoin");
    const seq = ++this.seq;
    this.myEpoch = null;
    for (const id of [...this.peers.keys()]) this.close(id);
    this.set({ status: "reconnecting" });
    void this.join(seq);
  }

  private onDisconnectReason = (reason: string) => {
    this.note(`disconnect ${reason}`);
    this.onDisconnect();
  };

  private onDisconnect = () => {
    if (this.snap.status !== "on" && this.snap.status !== "connecting" && this.snap.status !== "reconnecting") return;
    // stop all media the moment we lose the game connection: no stale permissions
    this.seq++;
    this.myEpoch = null;
    for (const id of [...this.peers.keys()]) this.close(id);
    this.awaitingSeat = true;
    this.set({ status: "reconnecting", speaking: new Set() });
  };

  private onConnect = () => {
    this.note("connect");
    if (this.snap.status !== "reconnecting") return;
    // wait for the page to resume the seat and the server to send a fresh state (see update);
    // if no state comes, give up cleanly instead of spinning forever
    this.awaitingSeat = true;
    const seq = this.seq;
    this.later(() => {
      if (seq === this.seq && this.awaitingSeat && this.snap.status === "reconnecting") this.stop("Lost your seat in the game. Rejoin the game, then tap Join.");
    }, 15000);
  };

  private onKicked = () => this.stop();
  private onEndedElsewhere = () => this.stop("Voice moved to your other tab or device.");
  private onVisible = () => {
    this.note(`visibility ${document.visibilityState}`);
    if (document.visibilityState !== "visible" || this.snap.status !== "on") return;
    void this.ctx?.resume().catch(() => {});
    this.watch();
  };

  /* ---------------- links ---------------- */

  private expected() {
    const v = this.view;
    if (!v) return new Map<string, number>();
    return new Map(v.players.filter((p) => p.voice && !p.bot && p.id !== this.meId).map((p) => [p.id, p.voice!.epoch]));
  }

  /** Make the links we have match who is in the voice room. Only the lower id ever calls. */
  private reconcile() {
    const members = this.expected();
    for (const [id, peer] of this.peers) {
      if (!members.has(id)) this.close(id);
      else if (members.get(id) !== peer.epoch) {
        // they started a new session: drop the old link; the caller makes a new one
        this.close(id);
      }
    }
    const now = Date.now();
    for (const [id, epoch] of members) {
      if (this.peers.has(id) || this.meId >= id) continue;
      const b = this.backoff.get(id);
      if (b && now < b.next) continue;
      void this.call(id, epoch);
    }
  }

  private noteRetry(id: string) {
    const b = this.backoff.get(id) ?? { tries: 0, next: 0 };
    b.tries++;
    b.next = Date.now() + Math.min(8000, 800 * 2 ** (b.tries - 1)) + Math.random() * 600;
    this.backoff.set(id, b);
  }

  /** The caller creates the audio channel; the answering side uses the one the offer brings. */
  private makePeer(id: string, epoch: number, cid: string, caller: boolean): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.setAttribute("playsinline", "");
    this.box?.appendChild(audio);
    const peer: Peer = {
      id, epoch, cid, born: Date.now(), connectedAt: null, downSince: null, pc, audio, stream: null, pending: [],
      analyser: null, wantSend: false, sending: null, sendQueue: Promise.resolve(), recv: false, broken: false, lastBytes: 0, flat: 0,
    };
    audio.muted = true; // silent until the rules say we may hear them
    // start silent; the rules decide (applyRules) before anything is sent. Only the caller adds
    // the channel: an answer must reuse the channel from the offer, or its audio goes nowhere.
    if (caller) pc.addTransceiver("audio", { direction: "sendrecv", streams: this.local ? [this.local] : [] });
    pc.onicecandidate = (e) => {
      if (!e.candidate || this.peers.get(id) !== peer) return;
      const c = e.candidate.toJSON();
      this.signal(id, peer.epoch, { cid, kind: "ice", candidate: { candidate: c.candidate ?? "", sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex } });
    };
    pc.ontrack = (e) => {
      if (this.peers.get(id) !== peer) return;
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      peer.stream = stream;
      audio.muted = true;
      audio.srcObject = stream;
      peer.analyser = this.ctx ? this.analyse(stream) : null;
      this.applyRulesFor(peer); // unmutes and plays only if we may hear them
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== peer) return;
      const st = pc.connectionState;
      if (st === "connected") {
        peer.connectedAt ??= Date.now();
        peer.downSince = null;
        this.backoff.delete(id);
      } else if (st === "disconnected" || st === "failed") {
        peer.downSince ??= Date.now();
      }
      if (st === "failed") this.watch();
      this.countRecovering();
    };
    this.peers.set(id, peer);
    this.missingSince.delete(id);
    this.countRecovering();
    return peer;
  }

  private async call(id: string, epoch: number) {
    const peer = this.makePeer(id, epoch, rid(), true);
    this.noteRetry(id); // backoff applies if this attempt doesn't connect
    this.applyRulesFor(peer);
    try {
      const offer = await peer.pc.createOffer();
      if (this.peers.get(id) !== peer) return;
      const sdp = lightOpus(offer.sdp ?? "");
      await peer.pc.setLocalDescription({ type: "offer", sdp });
      if (this.peers.get(id) !== peer) return;
      this.signal(id, epoch, { cid: peer.cid, kind: "offer", sdp });
    } catch {
      if (this.peers.get(id) === peer) this.close(id);
    }
  }

  private onSignal = async ({ from, fromEpoch, data }: { from: string; fromEpoch: number; data: VoiceSignal }) => {
    if (this.snap.status !== "on" || !data || this.myEpoch === null) return;
    const known = this.expected().get(from);
    if (known !== undefined && fromEpoch < known) return; // from an older session of theirs
    try {
      if (data.kind === "repair") {
        // the answering side lost its link to us: rebuild it (we are the caller), at most every 5 s
        if (this.meId >= from) return;
        const last = this.lastRepair.get(from) ?? 0;
        if (Date.now() - last < 5000) return;
        this.lastRepair.set(from, Date.now());
        const p = this.peers.get(from);
        if (p && p.pc.connectionState === "connected" && Date.now() - p.born < 3000) return;
        this.note(`repair from ${from.slice(0, 4)}`);
        this.close(from);
        this.backoff.delete(from);
        this.reconcile();
        return;
      }
      if (data.kind === "offer") {
        if (this.meId < from) return; // we are the caller for this pair; never answer
        this.close(from);
        const peer = this.makePeer(from, fromEpoch, data.cid, false);
        await peer.pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        if (this.peers.get(from) !== peer) return;
        // the offer's audio channel: make it two-way and attach our mic per the rules
        const tr = peer.pc.getTransceivers()[0];
        if (tr) {
          tr.direction = "sendrecv";
          if (this.local) tr.sender.setStreams?.(this.local);
        }
        this.applyRulesFor(peer);
        const early = this.earlyIce.get(`${from}:${data.cid}`);
        if (early) peer.pending.push(...early.list);
        this.earlyIce.delete(`${from}:${data.cid}`);
        await this.flush(peer);
        const answer = await peer.pc.createAnswer();
        if (this.peers.get(from) !== peer) return;
        const sdp = lightOpus(answer.sdp ?? "");
        await peer.pc.setLocalDescription({ type: "answer", sdp });
        if (this.peers.get(from) !== peer) return;
        this.signal(from, fromEpoch, { cid: data.cid, kind: "answer", sdp });
        void capBitrate(peer.pc);
        return;
      }
      const peer = this.peers.get(from);
      if (data.kind === "ice" && (!peer || peer.cid !== data.cid)) {
        // ICE can arrive before the offer is handled: keep a few, briefly
        const key = `${from}:${data.cid}`;
        if (!this.earlyIce.has(key) && this.earlyIce.size >= EARLY_ICE_KEYS) {
          const oldest = [...this.earlyIce.entries()].sort((x, y) => x[1].at - y[1].at)[0];
          if (oldest) this.earlyIce.delete(oldest[0]);
        }
        const e = this.earlyIce.get(key) ?? { at: Date.now(), list: [] };
        if (e.list.length < EARLY_ICE_MAX) e.list.push(data.candidate);
        this.earlyIce.set(key, e);
        return;
      }
      if (!peer || peer.cid !== data.cid) return; // a message for an old link
      if (data.kind === "answer") {
        if (peer.pc.signalingState !== "have-local-offer") return;
        await peer.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        if (this.peers.get(from) !== peer) return;
        await this.flush(peer);
        void capBitrate(peer.pc);
      } else if (data.kind === "ice") {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else if (peer.pending.length < EARLY_ICE_MAX) peer.pending.push(data.candidate);
      }
    } catch {
      /* a broken handshake is rebuilt by the watchdog */
    }
  };

  private async flush(peer: Peer) {
    for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
  }

  private signal(to: string, toEpoch: number, data: VoiceSignal) {
    this.socket.emit("voice:signal", { to, toEpoch, data });
  }

  private closePeer(p: Peer) {
    if (this.peers.get(p.id) === p) return this.close(p.id);
    try {
      p.pc.close();
    } catch {}
  }

  private close(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null;
    try {
      p.pc.close();
    } catch {}
    p.audio.pause();
    p.audio.srcObject = null;
    p.audio.remove();
    this.countRecovering();
  }

  /* ---------------- who hears whom ---------------- */

  private applyRules() {
    for (const peer of this.peers.values()) this.applyRulesFor(peer);
  }

  private applyRulesFor(peer: Peer) {
    const rule = this.view?.voice.links[peer.id] ?? { send: false, recv: false };
    peer.recv = rule.recv;
    peer.audio.muted = !rule.recv || this.snap.deafened;
    if (rule.recv && !this.snap.deafened) this.play(peer);
    peer.wantSend = rule.send;
    this.syncSender(peer);
  }

  /** Serialised, confirmed sender update. A failed stop closes the link: privacy first. */
  private syncSender(peer: Peer) {
    peer.sendQueue = peer.sendQueue.then(async () => {
      if (this.peers.get(peer.id) !== peer) return;
      const target = peer.wantSend ? (this.local?.getAudioTracks()[0] ?? null) : null;
      const sender = peer.pc.getTransceivers()[0]?.sender;
      if (!sender) return; // the answering side attaches once the offer arrives
      if (sender.track === target) {
        peer.sending = target;
        return;
      }
      try {
        await sender.replaceTrack(target);
        peer.sending = sender.track;
        if (sender.track !== target) throw new Error("not applied");
      } catch {
        // only act on the link this attempt was for, never on a replacement with the same id
        if (this.peers.get(peer.id) !== peer) {
          if (!peer.wantSend) this.closePeer(peer); // still make sure the old one can't send
          return;
        }
        if (!peer.wantSend) this.close(peer.id); // couldn't stop sending: cut the link now
        else peer.broken = true; // couldn't start sending: the watchdog rebuilds it
      }
    });
  }

  private play(peer: Peer) {
    if (!peer.recv || this.snap.deafened || !peer.audio.srcObject || !peer.audio.paused) return;
    peer.audio.play().then(
      () => this.snap.playBlocked && this.set({ playBlocked: [...this.peers.values()].some((p) => p.recv && p.audio.paused && p.audio.srcObject) }),
      (e: unknown) => {
        if (e instanceof DOMException && e.name === "NotAllowedError") this.set({ playBlocked: true });
      }
    );
  }

  /* ---------------- watchdog ---------------- */

  private watch = () => {
    if (this.snap.status !== "on" || this.myEpoch === null) return;
    const now = Date.now();
    if (!this.confirmed) {
      // no state has shown our admission: one bounded resync after 6 s, never a quick double join
      if (now - this.admittedAt > 6000) this.rejoinNow();
      return;
    }
    for (const p of [...this.peers.values()]) {
      const st = p.pc.connectionState;
      const stuck = st !== "connected" && p.connectedAt === null && now - p.born > CONNECT_LIMIT_MS;
      const down = p.downSince !== null && now - p.downSince > DOWN_LIMIT_MS;
      if (st === "failed" || st === "closed" || stuck || down || p.broken) {
        this.close(p.id);
        continue;
      }
      // allowed to hear them but playback stopped (the browser paused it): try again
      if (st === "connected" && p.recv && !this.snap.deafened) this.play(p);
      // the sender lost our track (mic swapped or cut): put it back
      if (p.wantSend && p.sending !== (this.local?.getAudioTracks()[0] ?? null)) this.syncSender(p);
    }
    for (const [k, e] of this.earlyIce) if (now - e.at > 10000) this.earlyIce.delete(k);
    const t = this.local?.getAudioTracks()[0];
    if (!t || t.readyState === "ended") void this.reacquireMic();
    else if (this.micMutedSince !== null && now - this.micMutedSince > 8000) {
      this.micMutedSince = now;
      if (!this.snap.micProblem) this.set({ micProblem: "Your phone paused the microphone. Trying again." });
      void this.reacquireMic();
    }
    // answering side: if the caller's link is missing for a while, ask the caller to rebuild it
    for (const [id, epoch] of this.expected()) {
      const p = this.peers.get(id);
      if (p && p.pc.connectionState === "connected") {
        this.missingSince.delete(id);
        continue;
      }
      if (!this.missingSince.has(id)) this.missingSince.set(id, now);
      if (this.meId > id && now - this.missingSince.get(id)! > REPAIR_AFTER_MS && now - (this.lastRepair.get(id) ?? 0) > 6000) {
        this.lastRepair.set(id, now);
        this.note(`ask repair ${id.slice(0, 4)}`);
        this.signal(id, epoch, { cid: "", kind: "repair" });
      }
    }
    if (++this.tick % 2 === 0) void this.checkStalls();
    this.reconcile();
    this.countRecovering();
  };

  /**
   * A link can say "connected" and still carry nothing. If we may hear someone, their phone keeps
   * sending (even silence sends small packets), so no inbound bytes for ~12 s means it is stuck.
   */
  private async checkStalls() {
    for (const p of [...this.peers.values()]) {
      if (p.pc.connectionState !== "connected" || !p.recv) {
        p.flat = 0;
        continue;
      }
      let bytes = 0;
      try {
        (await p.pc.getStats()).forEach((r) => {
          if (r.type === "inbound-rtp" && r.kind === "audio") bytes += r.bytesReceived ?? 0;
        });
      } catch {
        continue;
      }
      if (this.peers.get(p.id) !== p) continue;
      p.flat = bytes > p.lastBytes ? 0 : p.flat + 1;
      p.lastBytes = bytes;
      if (p.flat >= STALL_CHECKS) {
        this.note(`stalled ${p.id.slice(0, 4)}`);
        p.flat = 0;
        if (this.meId < p.id) this.close(p.id);
        else this.signal(p.id, p.epoch, { cid: "", kind: "repair" });
      }
    }
  }

  /** Get a fresh mic while still in the call. A failure keeps the call (listening) and says so. */
  private async reacquireMic() {
    if (this.reacquiring || this.snap.status !== "on") return;
    this.reacquiring = true;
    const seq = this.seq;
    try {
      const mic = await this.openMic();
      if (seq !== this.seq || (this.snap.status as VoiceStatus) !== "on") {
        if ("stream" in mic) mic.stream.getTracks().forEach((t) => t.stop()); // left or rejoined meanwhile
        return;
      }
      if (!("stream" in mic)) {
        this.note(`mic reacquire failed ${mic.error}`);
        this.set({
          micProblem:
            mic.error === "denied"
              ? "Microphone blocked. You can still listen. Allow the microphone, then tap Retry mic."
              : "Microphone unavailable. You can still listen. Tap Retry mic.",
        });
        return;
      }
      this.useLocal(mic.stream);
      this.micMutedSince = null;
      if (this.ctx) this.localAnalyser = this.analyse(mic.stream);
      for (const p of this.peers.values()) this.syncSender(p);
      this.note("mic reacquired");
      if (this.snap.micProblem) this.set({ micProblem: null });
    } finally {
      this.reacquiring = false;
    }
  }

  /** The person tapped "Retry mic". */
  retryMic() {
    void this.reacquireMic();
  }

  private countRecovering() {
    // everyone we should have a working link with, minus the ones that work
    let n = 0;
    for (const [id] of this.expected()) {
      const p = this.peers.get(id);
      if (!p || p.pc.connectionState !== "connected") n++;
    }
    if (this.snap.status !== "on") n = 0;
    if (n !== this.snap.recovering) this.set({ recovering: n });
  }

  /* ---------------- talking bots ---------------- */
  // Bots are not WebRTC peers. While a bot sits in voice, this phone records one sentence at a time
  // while I'm talking (never at night, never muted) and sends it to the server; the server answers with
  // a bot's clip, played here only if the server says I may hear that bot.

  private rec: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private recStart = 0;
  private recLastVoice = 0;
  private recSend = false;
  private botClips = new Map<string, { el: HTMLAudioElement; url: string; analyser: AnalyserNode | null; node: MediaElementAudioSourceNode | null }>();

  private botsListening() {
    const v = this.view;
    if (!v || this.snap.status !== "on" || this.snap.muted || v.voice.hostMuted || !v.voice.canTalk) return false;
    if (!["lobby", "dawn", "day", "vote", "result", "over"].includes(v.phase)) return false;
    const me = v.players.find((p) => p.id === this.meId);
    if (!me || (!me.alive && v.phase !== "lobby" && v.phase !== "over")) return false;
    return v.players.some((p) => p.bot && p.voice) && typeof MediaRecorder !== "undefined" && !!this.local;
  }

  /** Runs with the meter: start a recording when I start talking, send it after a short pause. */
  private listenForBots() {
    if (!this.botsListening()) return this.stopUtterance(false);
    const now = Date.now();
    const talking = this.level(this.localAnalyser) > 0.05;
    if (talking) this.recLastVoice = now;
    if (!this.rec && talking) {
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported?.(m));
      try {
        const rec = new MediaRecorder(this.local!, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
        this.recChunks = [];
        rec.ondataavailable = (e) => e.data.size && this.recChunks.push(e.data);
        rec.onstop = () => void this.sendUtterance(rec);
        rec.start(250);
        this.rec = rec;
        this.recStart = now;
      } catch {
        this.rec = null;
      }
      return;
    }
    if (this.rec && (now - this.recLastVoice > 800 || now - this.recStart > 12000)) this.stopUtterance(true);
  }

  private stopUtterance(send: boolean) {
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    this.recSend = send && Date.now() - this.recStart > 600; // a cough or a click is not a sentence
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {}
  }

  private async sendUtterance(rec: MediaRecorder) {
    const chunks = this.recChunks;
    this.recChunks = [];
    if (!this.recSend || !chunks.length) return;
    const mime = (rec.mimeType || chunks[0].type || "audio/webm").toLowerCase();
    const blob = new Blob(chunks, { type: mime });
    if (blob.size < 1500 || blob.size > 600_000) return;
    this.socket.emit("voice:utterance", { audio: await blob.arrayBuffer(), mime });
  }

  private onBotSay = (p: { botId: string; text: string; audio: ArrayBuffer | Uint8Array; mime: string }) => {
    if (this.snap.status !== "on" || this.snap.deafened || this.view?.phase === "night") return;
    this.endBotClip(p.botId);
    const bytes = p.audio instanceof Uint8Array ? p.audio : new Uint8Array(p.audio);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: p.mime || "audio/wav" }));
    const el = new Audio(url);
    let node: MediaElementAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    if (this.ctx) {
      try {
        node = this.ctx.createMediaElementSource(el);
        analyser = this.ctx.createAnalyser();
        analyser.fftSize = 512;
        node.connect(analyser);
        analyser.connect(this.ctx.destination);
      } catch {
        node = analyser = null;
      }
    }
    this.botClips.set(p.botId, { el, url, analyser, node });
    el.onended = el.onerror = () => this.endBotClip(p.botId, el);
    void this.ctx?.resume().catch(() => {});
    el.play().catch(() => this.set({ playBlocked: true }));
    this.note(`bot ${p.botId} says`);
  };

  private endBotClip(id: string, only?: HTMLAudioElement) {
    const c = this.botClips.get(id);
    if (!c || (only && c.el !== only)) return;
    this.botClips.delete(id);
    try {
      c.el.pause();
      c.node?.disconnect();
      c.analyser?.disconnect();
    } catch {}
    URL.revokeObjectURL(c.url);
  }

  /* ---------------- who is talking ---------------- */

  private analyse(stream: MediaStream) {
    if (!this.ctx) return null;
    try {
      const src = this.ctx.createMediaStreamSource(stream);
      const a = this.ctx.createAnalyser();
      a.fftSize = 512;
      src.connect(a); // not to the speakers: the audio element plays it
      return a;
    } catch {
      return null;
    }
  }

  private level(a: AnalyserNode | null) {
    if (!a) return 0;
    const buf = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += (v - 128) * (v - 128);
    return Math.sqrt(sum / buf.length) / 128;
  }

  private bandBuf: Uint8Array<ArrayBuffer> | null = null;
  /** The live voice of one person as four bands, low to high, each 0..1 (fills `out`; false if silent or unknown). */
  bands(id: string, out: Float32Array) {
    const a = id === this.meId ? (this.snap.muted ? null : this.localAnalyser) : this.peers.get(id)?.analyser ?? this.botClips.get(id)?.analyser ?? null;
    if (!a || this.view?.phase === "night") return false;
    if (!this.bandBuf || this.bandBuf.length !== a.frequencyBinCount) this.bandBuf = new Uint8Array(a.frequencyBinCount);
    a.getByteFrequencyData(this.bandBuf);
    // ~94 Hz per bin at 48 kHz: voice lives in roughly 100 Hz to 3 kHz
    const ranges = [[1, 3], [4, 7], [8, 14], [15, 30]];
    for (let b = 0; b < 4; b++) {
      const [lo, hi] = ranges[b];
      let m = 0;
      for (let k = lo; k <= hi; k++) m = Math.max(m, this.bandBuf[k]);
      out[b] = Math.min(1, Math.max(0, (m - 90) / 140)); // below the noise floor reads as rest
    }
    return true;
  }

  private meter = () => {
    if (document.hidden) return;
    const now = new Set<string>();
    // at night nobody's phone shows who is talking: it could give the mafia away
    if (this.view && this.view.phase !== "night") {
      if (!this.snap.muted && !this.view.voice.hostMuted && this.view.voice.canTalk && this.level(this.localAnalyser) > 0.04) now.add(this.meId);
      for (const p of this.peers.values()) if (p.recv && !this.snap.deafened && this.level(p.analyser) > 0.04) now.add(p.id);
      for (const [id, c] of this.botClips) if (!c.el.paused && (!c.analyser || this.level(c.analyser) > 0.02)) now.add(id);
    }
    this.listenForBots();
    const before = this.snap.speaking;
    if (now.size !== before.size || [...now].some((x) => !before.has(x))) this.set({ speaking: now });
  };

  /* ---------------- helpers ---------------- */

  private note(e: string) {
    this.events.push({ t: Date.now(), e: `${e}${typeof document !== "undefined" && document.hidden ? " (hidden)" : ""}` });
    if (this.events.length > 60) this.events.shift();
  }

  private set(p: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const fn of this.listeners) fn(this.snap);
  }
  private later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }
  private sleep(ms: number, seq: number) {
    return new Promise<void>((r) => this.later(() => r(), seq === this.seq ? ms : 0));
  }
  private clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.meterTimer) clearInterval(this.meterTimer);
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.meterTimer = this.watchTimer = null;
  }
  private stopMedia() {
    this.stopUtterance(false);
    for (const id of [...this.botClips.keys()]) this.endBotClip(id);
    this.local?.getTracks().forEach((t) => t.stop());
    this.local = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.localAnalyser = null;
  }
}
