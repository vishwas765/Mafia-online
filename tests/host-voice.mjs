import { io } from "socket.io-client";
const URL = process.env.BASE ?? "http://localhost:3123";
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = () => { const s = io(URL, { transports: ["websocket"] }); s.last = null; s.signals = []; s.on("state", (v) => (s.last = v)); s.on("voice:signal", (m) => s.signals.push(m)); return new Promise((r) => s.on("connect", () => r(s))); };
const emit = (s, ev, p) => new Promise((r) => s.emit(ev, p, r));

const host = await sock();
const r = await emit(host, "host:create", { name: "Hosty" });
ok(r.ok && r.token && r.code, "host and play: room + seat");
const code = r.code;
await wait(150);
ok(host.last?.kind === "player" && host.last.host && host.last.me.name === "Hosty", "host phone gets player view with host controls");
ok(host.last.players[0].host === true, "host seat flagged publicly");

const ps = [];
for (const n of ["Ana", "Ben", "Cal"]) { const s = await sock(); const j = await emit(s, "player:join", { code, name: n }); s.token = j.token; ok(j.ok, "join " + n); ps.push(s); }
await wait(150);
ok(ps.every((s) => s.last.host === null), "other players get no host controls");

// a normal player tries host commands
const [ana, ben, cal] = ps;
ana.emit("host:settings", { daySeconds: 60 }); ana.emit("host:addBot"); ana.emit("host:kick", { playerId: host.last.me.id }); ana.emit("host:start");
await wait(200);
ok(host.last.players.length === 4 && host.last.phase === "lobby" && host.last.host.settings.daySeconds === 180, "player can't use host commands");
// host can't kick self; host can change settings and kick
host.emit("host:kick", { playerId: host.last.me.id });
host.emit("host:settings", { daySeconds: 60 });
await wait(150);
ok(host.last.players.some((p) => p.id === host.last.me.id) && host.last.host.settings.daySeconds === 60, "host settings ok, can't kick self");

// view-only screen
const tv = await sock();
ok((await emit(tv, "watch:join", { code })).ok, "watch joins");
await wait(100);
ok(tv.last?.kind === "host", "watch gets host view");
tv.emit("host:addBot"); tv.emit("host:start");
await wait(150);
ok(host.last.players.length === 4, "watch screen can't control");

// voice
const vj = await Promise.all([host, ana, ben, cal].map((s) => emit(s, "voice:join", {})));
ok(vj.every((x) => x.ok && x.iceServers.length), "voice join with ice servers");
await wait(150);
ok(host.last.players.every((p) => p.voice), "everyone shows in voice");
const id = (s) => s.last.me.id;
ok(Object.values(ana.last.voice.links).every((l) => l.send && l.recv), "lobby: everyone hears everyone");
// signal relay only to members
const benEpoch = host.last.players.find((p) => p.id === id(ben)).voice.epoch;
ana.emit("voice:signal", { to: id(ben), toEpoch: benEpoch - 1, data: { cid: "x", kind: "offer", sdp: "v=0" } });
await wait(100);
ok(ben.signals.length === 0, "signal for an old session is dropped");
ana.emit("voice:signal", { to: id(ben), toEpoch: benEpoch, data: { cid: "x", kind: "offer", sdp: "v=0" } });
await wait(100);
ok(ben.signals.length === 1 && ben.signals[0].from === id(ana) && typeof ben.signals[0].fromEpoch === "number", "signal relayed with the sender's session");
// host moderation: players and view-only screens can't, the host can
ana.emit("host:voiceMute", { playerId: id(ben), muted: true }); ana.emit("host:voiceMuteAll", { muted: true });
await wait(150);
ok(!host.last.players.find((p) => p.id === id(ben)).voice.hostMuted && !host.last.host.voiceMuteAll, "a player can't use host mute");
host.emit("host:voiceMute", { playerId: id(ben), muted: true }); await wait(150);
ok(ben.last.voice.hostMuted && !ana.last.voice.links[id(ben)].recv && ben.last.voice.links[id(ana)].recv, "host mutes Ben: nobody hears him, he still hears");
host.emit("host:voiceMuteAll", { muted: true }); await wait(150);
ok(ana.last.voice.hostMuted && !host.last.voice.hostMuted && ana.last.voice.links[id(host)].recv, "mute everyone: not the host");
host.emit("host:voiceMuteAll", { muted: false }); await wait(150);
ok(!ana.last.voice.hostMuted && ben.last.voice.hostMuted, "lifting mute-everyone keeps Ben muted");
host.emit("host:voiceMute", { playerId: id(ben), muted: false }); await wait(150);
ok(!ben.last.voice.hostMuted, "host unmutes Ben");
// a second tab for Ana's seat takes over voice; the first is told; the old tab can't end it
const ana2 = await sock(); let ended = false; ana.on("voice:ended", () => (ended = true));
await emit(ana2, "player:resume", { code, token: (await emit(ana2, "player:join", { code, name: "x", token: ana.token }), ana.token) });
const v2 = await emit(ana2, "voice:join", {}); await wait(150);
ok(v2.ok && ended, "second tab takes over the voice session; first tab told");
ana.emit("voice:leave"); await wait(150);
ok(!!host.last.players.find((p) => p.id === id(ana)).voice, "old tab's Leave doesn't end the new session");
ana.emit("voice:signal", { to: id(ben), toEpoch: host.last.players.find((p) => p.id === id(ben)).voice.epoch, data: { cid: "y", kind: "offer", sdp: "v=0" } });
await wait(100);
ok(ben.signals.length === 1, "old tab can't signal for the seat");
ana2.disconnect(); await wait(150);
ok(!host.last.players.find((p) => p.id === id(ana)).voice, "closing the voice tab ends the session");
await emit(ana, "voice:join", {}); await wait(100);
ana.emit("voice:mute", { muted: true }); await wait(100);
ok(host.last.players.find((p) => p.id === id(ana)).voice.muted, "mute shows");

// start the game, check night rules
host.emit("host:start"); await wait(200);
ok(host.last.phase === "reveal", "host phone started the game");
for (const s of [host, ana, ben, cal]) s.emit("player:ready");
await wait(200);
ok(host.last.phase === "night", "night");
const all = [host, ana, ben, cal];
const mafia = all.filter((s) => s.last.me.role === "mafia");
const town = all.filter((s) => s.last.me.role !== "mafia");
ok(all.every((s) => Object.values(s.last.voice.links).every((l) => l.send && l.recv)), "night: voice continues, everyone alive hears everyone");
ok(new Set(all.map((s) => s.last.voice.note)).size === 1, "night: same voice note on every phone");
console.log("  mafia count", mafia.length, "roles", all.map((s) => s.last.me.role).join(","));
// non-host can't advance
ana === host || ana.emit("host:advance"); await wait(100);
ok(host.last.phase === "night", "player can't skip the night");
// night picks
for (const s of all) { const n = s.last.night; if (n) s.emit("player:night", { targetId: n.options[0].id }); }
await wait(300);
ok(host.last.phase === "dawn" || host.last.phase === "night", "night resolved or waiting: " + host.last.phase);
if (host.last.phase === "night") { host.emit("host:advance"); await wait(200); }
// host strip advance
host.emit("host:advance"); await wait(200);
console.log("  phase after host advance:", host.last.phase);
const dead = all.filter((s) => !s.last.me.alive);
const live = all.filter((s) => s.last.me.alive);
if (host.last.phase === "day" && dead.length) {
  const d = dead[0];
  ok(Object.entries(d.last.voice.links).every(([pid, l]) => !l.send && l.recv === !!all.find((s) => id(s) === pid)?.last.me.alive), "day: dead can't speak to the living but hears them");
  ok(live.every((s) => s.last.voice.links[id(d)]?.recv === false), "day: the living don't hear the dead");
} else console.log("  (nobody died this night)");
// leave voice on disconnect
cal.disconnect(); await wait(200);
ok(!host.last.players.find((p) => p.name === "Cal").voice, "disconnect leaves voice");
for (const s of [...all, tv]) s.disconnect();

// Just host + take a seat
const lap = await sock();
const r2 = await emit(lap, "host:create", {});
ok(r2.ok && !r2.token, "just host: big screen");
await wait(100);
ok(lap.last.kind === "host", "laptop gets host view");
const sit = await emit(lap, "host:sit", { name: "Lappy" });
ok(sit.ok && sit.token, "take a seat");
await wait(100);
ok(lap.last.kind === "player" && lap.last.host, "laptop now a player with controls");
const sit2 = await emit(lap, "host:sit", { name: "Again" });
ok(!sit2.ok, "can't sit twice");
lap.disconnect();
// host rights never carry over to another room on the same socket
const hA = await sock();
const rA = await emit(hA, "host:create", {});
const hB = await sock();
const rB = await emit(hB, "host:create", {});
await wait(100);
const pB = await emit(hA, "player:join", { code: rB.code, name: "Sneaky" });
ok(pB.ok, "room A's big screen joins room B as a player");
hA.emit("host:addBot"); hA.emit("host:start"); hA.emit("host:voiceMuteAll", { muted: true }); hA.emit("host:settings", { daySeconds: 60 });
await wait(200);
ok(hB.last.players.length === 1 && !hB.last.voiceMuteAll && hB.last.settings.daySeconds !== 60, "old host flag gives no power in room B (bots, mute, settings)");
const watcherA = await sock(); await emit(watcherA, "host:resume", { code: rA.code, hostToken: rA.hostToken });
await emit(watcherA, "watch:join", { code: rB.code });
watcherA.emit("host:addBot"); await wait(150);
ok(hB.last.players.length === 1, "host screen of A turned watcher of B can't control B");
const sitter = await sock(); await emit(sitter, "host:resume", { code: rA.code, hostToken: rA.hostToken });
await emit(sitter, "player:join", { code: rB.code, name: "Other" });
const sat = await emit(sitter, "host:sit", { name: "Nope" });
ok(!sat.ok, "host:sit after switching rooms is refused");
// a Leave for an older admission is ignored
const q = await sock(); await emit(q, "player:join", { code: rB.code, name: "Quinn" });
const j1 = await emit(q, "voice:join", {}); const j2 = await emit(q, "voice:join", {});
q.emit("voice:leave", { epoch: j1.epoch }); await wait(150);
ok(!!hB.last.players.find((p) => p.name === "Quinn").voice, "Leave for an older admission doesn't end the newer one");
q.emit("voice:leave", { epoch: j2.epoch }); await wait(150);
ok(!hB.last.players.find((p) => p.name === "Quinn").voice, "Leave for the current admission works");
for (const x of [hA, hB, watcherA, sitter, q]) x.disconnect();
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
