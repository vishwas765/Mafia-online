"use client";
/**
 * The voice room: every phone connects straight to every other phone (WebRTC, audio only).
 * The game server only passes the connection messages along and decides, per pair of players,
 * who may be heard. Both ends enforce it: the speaker stops sending, and the listener mutes
 * anything it shouldn't hear, so a changed phone can't overhear the mafia at night.
 */
import type { GameSocket } from "./client";
import type { PlayerView, VoiceSignal } from "@/game/types";

type Ice = RTCIceServer[];
interface Peer {
  id: string;
  born: number;
  epoch: number;
  cid: string;
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
  stream: MediaStream | null;
  pending: RTCIceCandidateInit[];
  analyser: AnalyserNode | null;
  send: boolean;
  recv: boolean;
}

export type VoiceStatus = "off" | "starting" | "on" | "denied" | "error";

export interface VoiceSnapshot {
  status: VoiceStatus;
  muted: boolean;
  deafened: boolean;
  speaking: Set<string>; // player ids talking right now (me included)
  error: string | null;
}

const rid = () => Math.random().toString(36).slice(2, 10);

/**
 * Keep the voice room light on phones: mono Opus, small bitrate, in-band error correction, and
 * DTX, so a phone sends almost nothing while its player is quiet. 15 people still means up to 14
 * small streams per phone, so every byte saved matters.
 */
function lightOpus(sdp: string) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!m) return sdp;
  const pt = m[1];
  const want = "minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=24000";
  const fmtp = new RegExp(`a=fmtp:${pt} ([^\r\n]*)`);
  if (fmtp.test(sdp)) {
    return sdp.replace(fmtp, (_l, params: string) => {
      const keep = params.split(";").filter((x) => !/^(minptime|useinbandfec|usedtx|stereo|sprop-stereo|maxaveragebitrate)=/.test(x.trim()));
      return `a=fmtp:${pt} ${[...keep, want].filter(Boolean).join(";")}`;
    });
  }
  return sdp.replace(m[0], `${m[0]}\r\na=fmtp:${pt} ${want}`);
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
  private ice: Ice = [];
  private local: MediaStream | null = null;
  private peers = new Map<string, Peer>();
  private view: PlayerView | null = null;
  private ctx: AudioContext | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(s: VoiceSnapshot) => void>();
  private box: HTMLDivElement | null = null;
  /** the server has us in the voice room right now (false while rejoining after a drop) */
  private inRoom = false;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  snap: VoiceSnapshot = { status: "off", muted: false, deafened: false, speaking: new Set(), error: null };

  constructor(socket: GameSocket) {
    this.socket = socket;
    socket.on("voice:signal", this.onSignal);
    socket.on("connect", this.onReconnect);
  }

  /** For tests and support: the state of each connection, no audio or secrets. */
  debug() {
    return [...this.peers.values()].map((p) => ({ id: p.id, born: p.born, me: this.meId, conn: p.pc.connectionState, ice: p.pc.iceConnectionState, sig: p.pc.signalingState, send: p.send, recv: p.recv }));
  }

  /** Received audio per peer, straight from the browser: proves audio arrives and is decoded. */
  async debugStats() {
    const out: { id: string; bytes: number; samples: number; playing: boolean }[] = [];
    for (const p of this.peers.values()) {
      let bytes = 0, samples = 0;
      const stats = await p.pc.getStats();
      stats.forEach((r) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          bytes += r.bytesReceived ?? 0;
          samples += r.totalSamplesReceived ?? 0;
        }
      });
      out.push({ id: p.id, bytes, samples, playing: !p.audio.paused && !!p.audio.srcObject });
    }
    return out;
  }

  subscribe(fn: (s: VoiceSnapshot) => void) {
    this.listeners.add(fn);
    fn(this.snap);
    return () => void this.listeners.delete(fn);
  }
  private set(p: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const fn of this.listeners) fn(this.snap);
  }

  /** Called on every game state: opens and closes connections and applies who-hears-whom. */
  update(view: PlayerView) {
    this.view = view;
    this.meId = view.me.id;
    if (this.snap.status !== "on" || !this.inRoom) return;
    const members = new Map(view.players.filter((p) => p.voice && p.id !== this.meId).map((p) => [p.id, p.voice!.epoch]));
    for (const [id, peer] of this.peers) {
      if (!members.has(id)) this.close(id); // left the voice room
      // they rejoined: the caller (lower id) starts again; the answering side waits for the new offer
      else if (this.meId < id && members.get(id) !== peer.epoch) this.close(id);
      else peer.epoch = members.get(id)!;
    }
    for (const [id, epoch] of members) {
      // the lower id calls, the other answers; only one side ever makes the offer
      if (!this.peers.has(id) && this.meId < id) void this.call(id, epoch);
    }
    this.applyRules();
  }

  async start() {
    if (this.snap.status === "on" || this.snap.status === "starting") return;
    this.set({ status: "starting", error: null });
    try {
      this.local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (e) {
      const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
      this.set({
        status: denied ? "denied" : "error",
        error: denied
          ? "Microphone blocked. Allow the microphone for this site in your browser settings, then try again."
          : "No microphone found on this device.",
      });
      return;
    }
    this.local.getAudioTracks().forEach((t) => (t.enabled = !this.snap.muted));
    try {
      this.ctx = new AudioContext();
      void this.ctx.resume();
      this.localAnalyser = this.analyse(this.local);
    } catch {
      this.ctx = null;
    }
    this.box ??= Object.assign(document.createElement("div"), { hidden: true });
    if (!this.box.isConnected) document.body.appendChild(this.box);
    await this.joinRoom();
  }

  /** tries: after a dropped connection the seat may take a moment to come back, so retry quietly */
  private joinRoom(tries = 1) {
    return new Promise<void>((resolve) => {
      this.socket.emit("voice:join", {}, (r) => {
        if (!r.ok) {
          if (tries > 1) {
            setTimeout(() => void this.joinRoom(tries - 1).then(resolve), 1000);
            return;
          }
          this.set({ status: "error", error: "Couldn't join the voice room. Try again." });
          this.stopMedia();
          return resolve();
        }
        this.ice = r.iceServers as Ice;
        this.inRoom = true;
        this.watchdog ??= setInterval(this.heal, 3000);
        this.socket.emit("voice:mute", { muted: this.snap.muted });
        this.set({ status: "on" });
        this.timer ??= setInterval(this.meter, 160);
        if (this.view) this.update(this.view);
        resolve();
      });
    });
  }

  stop() {
    if (this.snap.status === "off") return;
    this.inRoom = false;
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    this.socket.emit("voice:leave");
    for (const id of [...this.peers.keys()]) this.close(id);
    this.stopMedia();
    this.set({ status: "off", speaking: new Set() });
  }

  private stopMedia() {
    this.local?.getTracks().forEach((t) => t.stop());
    this.local = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.localAnalyser = null;
  }

  setMuted(muted: boolean) {
    this.local?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.set({ muted });
    if (this.snap.status === "on") this.socket.emit("voice:mute", { muted });
  }

  setDeafened(deafened: boolean) {
    this.set({ deafened });
    this.applyRules();
  }

  destroy() {
    this.stop();
    this.socket.off("voice:signal", this.onSignal);
    this.socket.off("connect", this.onReconnect);
    this.box?.remove();
  }

  /* ---------------- connections ---------------- */

  private makePeer(id: string, epoch: number, cid: string): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.setAttribute("playsinline", "");
    this.box?.appendChild(audio);
    const peer: Peer = { id, born: Date.now(), epoch, cid, pc, audio, stream: null, pending: [], analyser: null, send: true, recv: false }; // send: the track is attached below
    const track = this.local?.getAudioTracks()[0];
    if (track && this.local) pc.addTrack(track, this.local);
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      this.signal(id, { cid, kind: "ice", candidate: { candidate: c.candidate ?? "", sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex } });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      peer.stream = stream;
      audio.srcObject = stream;
      void audio.play().catch(() => {});
      peer.analyser = this.ctx ? this.analyse(stream) : null;
      this.applyRules();
    };
    pc.onconnectionstatechange = () => {
      // a dropped connection is rebuilt by the caller on the next update
      if (pc.connectionState === "failed" && this.peers.get(id) === peer) {
        this.close(id);
        if (this.view) this.update(this.view);
      }
    };
    this.peers.set(id, peer);
    return peer;
  }

  private async call(id: string, epoch: number) {
    const peer = this.makePeer(id, epoch, rid());
    this.applyRules();
    try {
      const offer = await peer.pc.createOffer();
      const sdp = lightOpus(offer.sdp ?? "");
      await peer.pc.setLocalDescription({ type: "offer", sdp });
      this.signal(id, { cid: peer.cid, kind: "offer", sdp });
    } catch {
      this.close(id);
    }
  }

  private onSignal = async ({ from, data }: { from: string; data: VoiceSignal }) => {
    if (this.snap.status !== "on" || !data) return;
    try {
      if (data.kind === "offer") {
        // an offer always starts a fresh connection on the answering side
        const epoch = this.view?.players.find((p) => p.id === from)?.voice?.epoch ?? 0;
        this.close(from);
        const peer = this.makePeer(from, epoch, data.cid);
        this.applyRules();
        await peer.pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        await this.flush(peer);
        const answer = await peer.pc.createAnswer();
        const sdp = lightOpus(answer.sdp ?? "");
        await peer.pc.setLocalDescription({ type: "answer", sdp });
        this.signal(from, { cid: data.cid, kind: "answer", sdp });
        void capBitrate(peer.pc);
        return;
      }
      const peer = this.peers.get(from);
      if (!peer || peer.cid !== data.cid) return; // a message from an old connection
      if (data.kind === "answer") {
        await peer.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        await this.flush(peer);
        void capBitrate(peer.pc);
      } else if (data.kind === "ice") {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate);
        else peer.pending.push(data.candidate);
      }
    } catch {
      /* a broken handshake is retried when the connection fails */
    }
  };

  private async flush(peer: Peer) {
    for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
  }

  private signal(to: string, data: VoiceSignal) {
    this.socket.emit("voice:signal", { to, data });
  }

  private close(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null;
    p.pc.close();
    p.audio.srcObject = null;
    p.audio.remove();
  }

  /** The phone lost its connection to the game: rejoin the voice room with fresh connections. */
  private onReconnect = () => {
    if (this.snap.status !== "on") return;
    this.inRoom = false; // no calls until the server has us back in the room
    for (const id of [...this.peers.keys()]) this.close(id);
    // wait a moment for the seat to be resumed first
    setTimeout(() => {
      if (this.snap.status === "on") void this.joinRoom(8);
    }, 600);
  };

  /**
   * Watchdog: a connection that hasn't come up within 12 s is rebuilt. The caller starts again;
   * the answering side drops its half so the next offer starts clean.
   */
  private heal = () => {
    if (this.snap.status !== "on" || !this.inRoom) return;
    let changed = false;
    for (const p of [...this.peers.values()]) {
      const st = p.pc.connectionState;
      if (st === "connected") continue;
      if (Date.now() - p.born > 12000) {
        this.close(p.id);
        changed = true;
      }
    }
    if (changed && this.view) this.update(this.view);
  };

  /** Who hears whom, from the server, applied on both ends. */
  private applyRules() {
    const links = this.view?.voice.links ?? {};
    const track = this.local?.getAudioTracks()[0] ?? null;
    for (const peer of this.peers.values()) {
      const rule = links[peer.id] ?? { send: false, recv: false };
      if (rule.send !== peer.send) {
        peer.send = rule.send;
        for (const s of peer.pc.getSenders()) void s.replaceTrack(rule.send ? track : null).catch(() => {});
      }
      peer.recv = rule.recv;
      peer.audio.muted = !rule.recv || this.snap.deafened;
    }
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

  private meter = () => {
    if (document.hidden) return; // nobody is looking: save the battery
    const now = new Set<string>();
    if (!this.snap.muted && this.view?.voice.canTalk && this.level(this.localAnalyser) > 0.04) now.add(this.meId);
    for (const p of this.peers.values()) if (p.recv && this.level(p.analyser) > 0.04) now.add(p.id);
    const before = this.snap.speaking;
    if (now.size !== before.size || [...now].some((x) => !before.has(x))) this.set({ speaking: now });
  };
}
