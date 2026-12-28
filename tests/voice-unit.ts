/* eslint-disable @typescript-eslint/no-explicit-any */
import { lightOpus } from "../src/lib/voice";
import { Room } from "../src/game/room";
let f = 0; const ok = (c: boolean, m: string) => { console.log(c ? "ok  " : "FAIL", m); if (!c) f++; };
// Opus: Codex's case, an existing fmtp, CRLF and LF, and applying twice
const a = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=rtcp-fb:111 transport-cc\r\n";
const A = lightOpus(a);
ok(A.includes("a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=24000\r\n"), "no fmtp: rtpmap kept whole (/2), fmtp added after it");
ok(!A.includes("24000/2"), "no '/2' moved onto the bitrate");
ok(lightOpus(A) === A, "applying twice changes nothing");
const b = "a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1;stereo=1\r\n";
const B = lightOpus(b);
ok(/a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=24000\r\n/.test(B) && (B.match(/a=fmtp:111/g) ?? []).length === 1, "existing fmtp: merged, stereo forced off, one fmtp line");
ok(lightOpus("a=rtpmap:111 opus/48000/2\na=x\n").includes("opus/48000/2\na=fmtp:111"), "LF-only SDP keeps LF");
ok(lightOpus("a=rtpmap:0 PCMU/8000\r\n") === "a=rtpmap:0 PCMU/8000\r\n", "no Opus: untouched");

// host mute
const r = new Room("T", () => {}, () => {});
const host = (r.join("Host", true) as any).player, p1 = (r.join("Ana") as any).player, p2 = (r.join("Ben") as any).player, p3 = (r.join("Cal") as any).player;
for (const p of [host, p1, p2, p3]) r.voiceJoin(p.id);
ok(r.canHear(p1.id, p2.id), "lobby: Ana heard");
r.hostMute(p1.id, true);
ok(!r.canHear(p1.id, p2.id) && !r.canHear(p1.id, host.id) && r.canHear(p2.id, p1.id), "Ana muted by host: not heard, still listens");
ok(r.voiceRules(p1.id).hostMuted && /Muted by the host/.test(r.voiceRules(p1.id).note), "Ana sees Muted by host");
r.hostMute(host.id, true);
ok(r.canHear(host.id, p1.id), "the host can't be host-muted");
r.hostMuteAll(true);
ok(!r.canHear(p2.id, p3.id) && !r.canHear(p3.id, p2.id) && r.canHear(host.id, p2.id), "mute everyone: all but the host silent");
const late = (r.join("Dee") as any).player; r.voiceJoin(late.id);
ok(!r.canHear(late.id, p2.id), "mute everyone covers a late joiner");
r.hostMuteAll(false);
ok(r.canHear(p2.id, p3.id) && r.canHear(late.id, p2.id) && !r.canHear(p1.id, p2.id), "lifting mute-everyone keeps Ana's own mute");
r.voiceMute(p2.id, true);
ok(r.canHear(p2.id, p3.id), "a personal mute isn't a host mute (the phone handles it)");
r.hostMute(p1.id, false);
ok(r.canHear(p1.id, p2.id) && r.voice.get(p1.id)!.muted === false, "unmuting Ana doesn't touch her own mic setting");
const pub = r.hostView("").players.find((x) => x.id === p1.id)!;
ok(pub.voice?.hostMuted === false, "public view shows host-mute state");
console.log(f ? f + " FAILED" : "ALL PASS");
process.exit(f ? 1 : 0);
