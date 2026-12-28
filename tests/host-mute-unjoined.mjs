// The host moderates voice without joining it (HANDOFF final check 4).
import { io } from "socket.io-client";
const URL = process.env.BASE ?? "http://localhost:3123";
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = () => { const s = io(URL, { transports: ["websocket"] }); s.last = null; s.on("state", (v) => (s.last = v)); return new Promise((r) => s.on("connect", () => r(s))); };
const emit = (s, ev, p) => new Promise((r) => s.emit(ev, p, r));
const host = await sock();
const { code } = await emit(host, "host:create", { name: "Hosty" });
const ps = [];
for (const n of ["Ana", "Ben"]) { const s = await sock(); await emit(s, "player:join", { code, name: n }); ps.push(s); }
const [ana, ben] = ps;
await Promise.all([ana, ben].map((s) => emit(s, "voice:join", {})));
await wait(200);
const benId = ben.last.me.id, anaId = ana.last.me.id;
ok(!host.last.players.find((p) => p.id === host.last.me.id).voice, "host is not in voice");
host.emit("host:voiceMute", { playerId: benId, muted: true }); await wait(200);
ok(host.last.players.find((p) => p.id === benId).voice.hostMuted && ben.last.voice.hostMuted, "host mutes Ben without joining voice");
ok(ana.last.voice.links[benId]?.recv === false && ben.last.voice.links[anaId]?.recv === true, "nobody hears Ben, Ben still hears Ana");
host.emit("host:voiceMuteAll", { muted: true }); await wait(200);
ok(host.last.host.voiceMuteAll && ana.last.voice.hostMuted, "mute everyone works without joining");
host.emit("host:voiceMuteAll", { muted: false }); host.emit("host:voiceMute", { playerId: benId, muted: false }); await wait(200);
ok(!ana.last.voice.hostMuted && !ben.last.voice.hostMuted && ana.last.voice.links[benId]?.recv, "lifting both restores everyone");
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
