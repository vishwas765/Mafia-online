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
  hostSockets: Set<string>;
  playerSockets: Map<string, Set<string>>; // playerId -> socket ids (a phone can reconnect)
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
  const push = (seat: Seat) => {
    const { room } = seat;
    const hv = room.hostView(`${joinBase()}/play/${room.code}`);
    for (const sid of seat.hostSockets) io.to(sid).emit("state", hv);
    for (const [pid, sids] of seat.playerSockets) {
      const v = room.playerView(pid);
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
    let role: { host: true } | { playerId: string } | null = null;

    const bindPlayer = (s: Seat, pid: string) => {
      seat = s;
      role = { playerId: pid };
      const set = s.playerSockets.get(pid) ?? new Set();
      set.add(socket.id);
      s.playerSockets.set(pid, set);
      s.room.setConnected(pid, true);
      push(s);
    };

    socket.on("host:create", async (p, ack) => {
      if (typeof ack !== "function") return;
      if (!(await hostAllowed(p?.accessToken))) return ack({ ok: false, error: "signin" });
      if (rooms.size >= MAX_ROOMS) {
        // drop the longest-idle room to make space
        const oldest = [...rooms.entries()].sort((a, b) => a[1].room.lastActivity - b[1].room.lastActivity)[0];
        if (oldest) {
          oldest[1].room.destroy();
          rooms.delete(oldest[0]);
        }
      }
      const code = newCode();
      const s: Seat = { room: null as unknown as Room, hostSockets: new Set([socket.id]), playerSockets: new Map() };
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
      rooms.set(code, s);
      seat = s;
      role = { host: true };
      ack({ ok: true, code, hostToken: s.room.hostToken });
      push(s);
    });

    socket.on("host:resume", ({ code, hostToken }, ack) => {
      const s = rooms.get(String(code).toUpperCase());
      if (!s || s.room.hostToken !== hostToken) return ack({ ok: false });
      seat = s;
      role = { host: true };
      s.hostSockets.add(socket.id);
      ack({ ok: true });
      push(s);
    });

    const asHost = (fn: (s: Seat) => void) => () => {
      if (seat && role && "host" in role) fn(seat);
    };
    socket.on("host:settings", (p) => seat && role && "host" in role && seat.room.updateSettings(p ?? {}));
    socket.on("host:start", asHost((s) => s.room.start()));
    socket.on("host:advance", asHost((s) => s.room.advance()));
    socket.on("host:again", asHost((s) => s.room.playAgain()));
    socket.on("host:addBot", asHost((s) => s.room.addBot()));
    socket.on("host:kick", ({ playerId }) => {
      if (!seat || !role || !("host" in role)) return;
      const p = seat.room.kick(playerId);
      if (!p) return;
      for (const sid of seat.playerSockets.get(p.id) ?? []) io.to(sid).emit("kicked");
      seat.playerSockets.delete(p.id);
    });

    socket.on("player:join", ({ code, name, token }, ack) => {
      const s = rooms.get(String(code ?? "").toUpperCase());
      if (!s) return ack({ ok: false, error: "No game with that code. Check the code on the big screen." });
      // a stored token means this phone already has a seat: give it back
      const existing = token ? s.room.byToken(token) : undefined;
      if (existing) {
        ack({ ok: true, token: existing.token });
        return bindPlayer(s, existing.id);
      }
      const r = s.room.join(String(name ?? ""));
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
      if (seat && role && "playerId" in role) fn(seat, role.playerId, payload);
    };
    socket.on("player:ready", () => {
      if (seat && role && "playerId" in role) seat.room.ready(role.playerId);
    });
    socket.on("player:night", asPlayer<{ targetId: string }>((s, pid, p) => s.room.nightPick(pid, String(p?.targetId))));
    socket.on("player:vote", asPlayer<{ targetId: string }>((s, pid, p) => s.room.vote(pid, String(p?.targetId))));

    socket.on("disconnect", () => {
      if (!seat || !role) return;
      if ("host" in role) {
        seat.hostSockets.delete(socket.id);
        return;
      }
      const set = seat.playerSockets.get(role.playerId);
      set?.delete(socket.id);
      if (!set || set.size === 0) seat.room.setConnected(role.playerId, false);
    });
  });
}
