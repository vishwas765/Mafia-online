/**
 * Real-time layer: Socket.IO rooms on top of Room.
 * Each socket only ever receives its own view; the host socket only gets HostView.
 */
import type { Server, Socket } from "socket.io";
import { createClient } from "@supabase/supabase-js";
import { narrate } from "./narrator";
import { Room } from "./room";
import type { ClientToServer, ServerToClient } from "./types";

type IO = Server<ClientToServer, ServerToClient>;
type S = Socket<ClientToServer, ServerToClient>;

interface Seat {
  room: Room;
  hostSockets: Set<string>; // the host's big screen (controls)
  watchSockets: Set<string>; // view-only big screens (no controls)
  playerSockets: Map<string, Set<string>>; // playerId -> socket ids (a phone can reconnect)
  /** playerId -> the one socket (tab) that holds that seat's voice session */
  voiceSockets: Map<string, string>;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O, they look like 1 and 0
const rooms = new Map<string, Seat>();
const MAX_ROOMS = 2000; // a public server: keep memory bounded

/**
 * Host-only login: when Supabase is set up, opening a room needs a valid signed-in session.
 * The token is checked with Supabase using the publishable key only (never the secret key).
 * Read at call time, because .env.local is loaded after this module is imported.
 */
async function hostAllowed(accessToken: string | undefined) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return true; // login not set up yet: hosting stays open for local testing
  if (!accessToken) return false;
  try {
    const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await sb.auth.getUser(accessToken);
    return !error && !!data.user;
  } catch {
    return false;
  }
}

/** STUN always; TURN when set in the environment (needed for some mobile networks). */
function iceServers() {
  const list: { urls: string | string[]; username?: string; credential?: string }[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  ];
  const turn = (process.env.TURN_URLS ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  if (turn.length) list.push({ urls: turn, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  return list;
}

function newCode() {
  for (;;) {
    let c = "";
    const buf = new Uint32Array(4);
    crypto.getRandomValues(buf);
    for (const n of buf) c += ALPHABET[n % ALPHABET.length];
    if (!rooms.has(c)) return c;
  }
}

export function attachGame(io: IO, joinBase: () => string) {
  const joinUrl = (room: Room) => `${joinBase()}/play/${room.code}`;
  const push = (seat: Seat) => {
    const { room } = seat;
    const hv = room.hostView(joinUrl(room));
    for (const sid of seat.hostSockets) io.to(sid).emit("state", hv);
    for (const sid of seat.watchSockets) io.to(sid).emit("state", hv);
    for (const [pid, sids] of seat.playerSockets) {
      const v = room.playerView(pid, joinUrl(room));
      if (v) for (const sid of sids) io.to(sid).emit("state", v);
    }
  };

  // clean up rooms idle for 3 hours
  setInterval(() => {
    const cutoff = Date.now() - 3 * 60 * 60 * 1000;
    for (const [code, seat] of rooms) {
      if (seat.room.lastActivity < cutoff) {
        seat.room.destroy();
        rooms.delete(code);
      }
    }
  }, 10 * 60 * 1000).unref?.();

  io.on("connection", (socket: S) => {
    let seat: Seat | null = null;
    /** this socket is the host's big screen */
    let hostScreen = false;
    /** the seat this socket plays as */
    let playerId: string | null = null;

    /**
     * Host controls: this room's host screen (still registered as one), or this room's host seat.
     * Identity flags are cleared on every switch (detach), so they never carry over to another room.
     */
    const isHost = () =>
      !!seat && ((hostScreen && seat.hostSockets.has(socket.id)) || (!!playerId && playerId === seat.room.hostPlayerId && !!seat.playerSockets.get(playerId)?.has(socket.id)));

    const leaveSeat = () => {
      if (!seat || !playerId) return;
      const set = seat.playerSockets.get(playerId);
      set?.delete(socket.id);
      if (!set || set.size === 0) seat.room.setConnected(playerId, false);
      // only the tab that holds the voice session can end it
      if (seat.voiceSockets.get(playerId) === socket.id) {
        seat.voiceSockets.delete(playerId);
        seat.room.voiceLeave(playerId);
      }
    };

    /** Leave every membership this socket holds and forget who it was. */
    const detach = () => {
      if (!seat) return;
      leaveSeat();
      seat.hostSockets.delete(socket.id);
      seat.watchSockets.delete(socket.id);
      const old = seat;
      seat = null;
      hostScreen = false;
      playerId = null;
      push(old);
    };

    const bindPlayer = (s: Seat, pid: string) => {
      if (seat && (seat !== s || playerId !== pid || hostScreen)) detach();
      seat = s;
      playerId = pid;
      const set = s.playerSockets.get(pid) ?? new Set();
      set.add(socket.id);
      s.playerSockets.set(pid, set);
      s.room.setConnected(pid, true);
      push(s);
    };

    socket.on("host:create", async (p, ack) => {
      if (typeof ack !== "function") return;
      if (!(await hostAllowed(p?.accessToken))) return ack({ ok: false, error: "signin" });
      detach();
      if (rooms.size >= MAX_ROOMS) {
        // drop the longest-idle room to make space
        const oldest = [...rooms.entries()].sort((a, b) => a[1].room.lastActivity - b[1].room.lastActivity)[0];
        if (oldest) {
          oldest[1].room.destroy();
          rooms.delete(oldest[0]);
        }
      }
      const code = newCode();
      const s: Seat = { room: null as unknown as Room, hostSockets: new Set(), watchSockets: new Set(), playerSockets: new Map(), voiceSockets: new Map() };
      s.room = new Room(
        code,
        () => push(s),
        async (e) => {
          s.room.narration = null;
          const line = await narrate(e, s.room.settings.theme);
          // only show it if the game hasn't moved on to a newer event meanwhile
          if (s.room.publicLog[s.room.publicLog.length - 1] === e) {
            s.room.narration = line;
            push(s);
          }
        }
      );
      // a bot speaks: send its clip to every phone in voice that may hear it
      s.room.onBotSay = (botId, text, clip) => {
        for (const [pid, sid] of s.voiceSockets) {
          if (s.room.botHeardBy(botId, pid)) io.to(sid).emit("bot:say", { botId, text, audio: clip.audio, mime: clip.mime });
        }
      };
      rooms.set(code, s);

      // "Host and play": the host takes the first seat and plays from this device
      if (typeof p?.name === "string") {
        const r = s.room.join(p.name, true, p.portrait);
        if (!r.ok) {
          rooms.delete(code);
          s.room.destroy();
          return ack({ ok: false, error: r.error });
        }
        ack({ ok: true, code, hostToken: s.room.hostToken, token: r.player.token });
        return bindPlayer(s, r.player.id);
      }

      // "Just host": this device is the big screen
      seat = s;
      hostScreen = true;
      s.hostSockets.add(socket.id);
      ack({ ok: true, code, hostToken: s.room.hostToken });
      push(s);
    });

    socket.on("host:resume", ({ code, hostToken }, ack) => {
      const s = rooms.get(String(code).toUpperCase());
      if (!s || s.room.hostToken !== hostToken) return ack({ ok: false });
      detach();
      seat = s;
      hostScreen = true;
      s.hostSockets.add(socket.id);
      ack({ ok: true });
      push(s);
    });

    // The big-screen host changes their mind and takes a seat on this same device.
    socket.on("host:sit", ({ name, portrait }, ack) => {
      if (typeof ack !== "function") return;
      if (!seat || !hostScreen || !seat.hostSockets.has(socket.id)) return ack({ ok: false, error: "Only the host can do that." });
      if (seat.room.hostPlayerId) return ack({ ok: false, error: "The host already has a seat." });
      const r = seat.room.join(String(name ?? ""), true, portrait);
      if (!r.ok) return ack(r);
      const s = seat;
      s.hostSockets.delete(socket.id);
      hostScreen = false;
      ack({ ok: true, token: r.player.token });
      bindPlayer(s, r.player.id);
    });

    socket.on("watch:join", ({ code }, ack) => {
      const s = rooms.get(String(code ?? "").toUpperCase());
      if (!s) return typeof ack === "function" && ack({ ok: false });
      detach();
      seat = s;
      s.watchSockets.add(socket.id);
      if (typeof ack === "function") ack({ ok: true });
      push(s);
    });

    const asHost = (fn: (s: Seat) => void) => () => {
      if (isHost()) fn(seat!);
    };
    socket.on("host:settings", (p) => isHost() && seat!.room.updateSettings(p ?? {}));
    socket.on("host:start", asHost((s) => s.room.start()));
    socket.on("host:advance", asHost((s) => s.room.advance()));
    socket.on("host:again", asHost((s) => s.room.playAgain()));
    socket.on("host:addBot", asHost((s) => s.room.addBot()));
    socket.on("host:voiceMute", (p) => {
      if (!isHost() || !p || typeof p.playerId !== "string") return;
      seat!.room.hostMute(p.playerId, !!p.muted);
    });
    socket.on("host:voiceMuteAll", (p) => {
      if (isHost()) seat!.room.hostMuteAll(!!p?.muted);
    });
    socket.on("host:kick", ({ playerId: target }) => {
      if (!isHost()) return;
      const p = seat!.room.kick(String(target));
      if (!p) return;
      for (const sid of seat!.playerSockets.get(p.id) ?? []) io.to(sid).emit("kicked");
      seat!.playerSockets.delete(p.id);
      seat!.voiceSockets.delete(p.id);
    });

    socket.on("player:join", ({ code, name, token, portrait }, ack) => {
      const s = rooms.get(String(code ?? "").toUpperCase());
      if (!s) return ack({ ok: false, error: "No game with that code. Check the code with your host." });
      // a stored token means this phone already has a seat: give it back
      const existing = token ? s.room.byToken(token) : undefined;
      if (existing) {
        ack({ ok: true, token: existing.token });
        return bindPlayer(s, existing.id);
      }
      const r = s.room.join(String(name ?? ""), false, portrait);
      if (!r.ok) return ack(r);
      ack({ ok: true, token: r.player.token });
      bindPlayer(s, r.player.id);
    });

    socket.on("player:resume", ({ code, token }, ack) => {
      const s = rooms.get(String(code ?? "").toUpperCase());
      const p = s && token ? s.room.byToken(token) : undefined;
      if (!s || !p) return ack({ ok: false, error: "seat-not-found" });
      ack({ ok: true });
      bindPlayer(s, p.id);
    });

    const asPlayer = <T,>(fn: (s: Seat, pid: string, payload: T) => void) => (payload: T) => {
      if (seat && playerId) fn(seat, playerId, payload);
    };
    socket.on("player:ready", () => {
      if (seat && playerId) seat.room.ready(playerId);
    });
    socket.on("player:night", asPlayer<{ targetId: string }>((s, pid, p) => s.room.nightPick(pid, String(p?.targetId))));
    socket.on("player:vote", asPlayer<{ targetId: string }>((s, pid, p) => s.room.vote(pid, String(p?.targetId))));

    /* ---------- voice room: the server only passes connection messages between two seats ---------- */
    socket.on("voice:join", (_p, ack) => {
      if (typeof ack !== "function") return;
      // test knob only (never set in production): hold the reply to test Leave while joining
      const hold = Number(process.env.VOICE_TEST_JOIN_DELAY_MS || 0);
      if (hold > 0 && !joinHeld) {
        joinHeld = true;
        setTimeout(() => {
          joinHeld = false;
          admit(ack);
        }, hold);
        return;
      }
      admit(ack);
    });
    let joinHeld = false;
    const admit = (ack: (r: { ok: true; epoch: number; iceServers: { urls: string | string[]; username?: string; credential?: string }[] } | { ok: false }) => void) => {
      if (!seat || !playerId) return ack({ ok: false });
      // one voice session per seat: a newer tab takes over and the old one is told to stop
      const prev = seat.voiceSockets.get(playerId);
      if (prev && prev !== socket.id) io.to(prev).emit("voice:ended");
      const epoch = seat.room.voiceJoin(playerId);
      if (epoch === null) return ack({ ok: false });
      seat.voiceSockets.set(playerId, socket.id);
      ack({ ok: true, epoch, iceServers: iceServers() });
    };
    const holdsVoice = () => !!seat && !!playerId && seat.voiceSockets.get(playerId) === socket.id;
    socket.on("voice:leave", (p) => {
      if (!holdsVoice()) return;
      // a Leave from an older admission (a late reply after a newer join) must not end this one
      if (typeof p?.epoch === "number" && p.epoch !== seat!.room.voice.get(playerId!)?.epoch) return;
      seat!.voiceSockets.delete(playerId!);
      seat!.room.voiceLeave(playerId!);
    });
    socket.on("voice:mute", (p) => holdsVoice() && seat!.room.voiceMute(playerId!, !!p?.muted));
    socket.on("voice:utterance", (p) => {
      const raw = p?.audio as unknown;
      if (!holdsVoice() || !p || !(Buffer.isBuffer(raw) || raw instanceof ArrayBuffer) || typeof p.mime !== "string") return;
      const audio = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
      if (audio.length < 1500 || audio.length > 600_000 || !/^audio\/(webm|ogg|mp4)/.test(p.mime)) return;
      void seat!.room.hearUtterance(playerId!, audio, p.mime).catch(() => {});
    });
    socket.on("voice:signal", (p) => {
      if (!holdsVoice() || !p || typeof p.to !== "string" || !p.data) return;
      const { room } = seat!;
      const mine = room.voice.get(playerId!);
      const theirs = room.voice.get(p.to);
      // both in this room's voice room, and meant for the receiver's current session
      if (!mine || !theirs || p.toEpoch !== theirs.epoch) return;
      if (JSON.stringify(p.data).length > 20000) return;
      const target = seat!.voiceSockets.get(p.to);
      if (target) io.to(target).emit("voice:signal", { from: playerId!, fromEpoch: mine.epoch, data: p.data });
    });

    socket.on("disconnect", () => {
      detach();
    });
  });
}
