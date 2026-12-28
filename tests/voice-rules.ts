/* eslint-disable @typescript-eslint/no-explicit-any */
// Who hears whom, by phase (request 04: voice is continuous and public, day and night).
import { Room } from "../src/game/room";
let f = 0; const ok = (c: boolean, m: string) => { console.log(c ? "ok  " : "FAIL", m); if (!c) f++; };
const r = new Room("T", () => {}, () => {});
for (const n of ["a", "b", "c", "d", "e", "f"]) r.join(n);
r.updateSettings({ mafiaCount: 2 });
r.start(); r.players.forEach((p) => r.ready(p.id));
const [m1, m2] = r.players.filter((p) => p.role === "mafia"); const town = r.players.filter((p) => p.role !== "mafia");
ok(r.phase === "night", "night");
ok(r.canHear(town[0].id, town[1].id) && r.canHear(town[0].id, m1.id) && r.canHear(m1.id, town[0].id) && r.canHear(m1.id, m2.id), "night: everyone alive hears everyone");
const notes = new Set(r.players.map((p) => r.voiceRules(p.id).note));
ok(notes.size === 1 && /public/.test([...notes][0]), "night: one public note for every phone (no role tell)");
town[0].alive = false;
ok(!r.canHear(town[0].id, m1.id) && r.canHear(m1.id, town[0].id), "night: out players hear the living, aren't heard");
town[1].alive = false;
ok(r.canHear(town[0].id, town[1].id), "night: out to out");
(r as any).phase = "day";
ok(r.canHear(m1.id, town[0].id) && !r.canHear(town[0].id, m1.id) && r.canHear(town[0].id, town[1].id), "day: same rules as night");
(r as any).phase = "over";
ok(r.canHear(town[0].id, m1.id), "over: all");
console.log(f ? f + " FAIL" : "ALL PASS");
process.exit(f ? 1 : 0);
