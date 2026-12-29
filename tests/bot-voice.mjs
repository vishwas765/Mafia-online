// Talking bots in the voice room (test build + fake Sarvam/ElevenLabs on :3999, see tests/README.md).
// Two people in voice, two bots: Byte (Sarvam voice) and Nova (ElevenLabs voice).
import { chromium } from 'playwright-core';
const BASE = process.env.BASE ?? 'http://localhost:3123', FAKE = 'http://127.0.0.1:3999';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(400); } return null; };
const fakeLog = async () => (await fetch(FAKE + '/log')).json();
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const phone = async (tag) => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] }); const p = await c.newPage(); p.on('pageerror', (e) => errors.push(tag + ': ' + e.message)); return p; };
const host = await phone('host');
await host.goto(BASE + '/host'); await host.fill('#host-name', 'Vishwas'); await host.click('text=Open the room and sit down'); await host.waitForURL(/\/play\//);
const code = host.url().split('/').pop();
const ana = await phone('ana');
await ana.goto(`${BASE}/play/${code}`); await ana.fill('#name', 'Ananya'); await ana.click('text=Join the game'); await ana.waitForSelector('text=You’re in');
for (let i = 0; i < 2; i++) { await host.getByRole('button', { name: 'Add a bot' }).click(); await sleep(900); }
await sleep(800);
ok(await ana.evaluate(() => /ElevenLabs or Sarvam/.test(document.querySelector('section[aria-label="Voice room"]')?.textContent ?? '')), 'before joining, the voice card says clips go to ElevenLabs or Sarvam');
for (const p of [host, ana]) await p.click('button[aria-label="Join"]');
await sleep(3000);
// bots sit in voice (the strip shows all four), but are never WebRTC peers
for (const [tag, p] of [['host', host], ['ana', ana]]) {
  ok(await until(() => p.evaluate(() => document.querySelectorAll('.voice-cast-slot').length === 4), 15000), `${tag}: the voice strip shows 2 people + 2 bots`);
  ok(await until(() => p.evaluate(() => (window.__voiceDebug?.() ?? []).length === 1), 20000), `${tag}: exactly one WebRTC link (to the other person), none to bots`);
}
ok(await until(() => host.evaluate(() => /4 in voice/.test(document.querySelector('button[aria-controls="voice-panel"]')?.textContent ?? '')), 8000), 'pill counts bots in voice (4 in voice)');
// speech flows: a sentence -> STT (auto language) -> named bot replies in its own provider's voice
const log1 = await until(async () => { const l = await fakeLog(); return l.filter((e) => e.path.startsWith('/v1/speech-to-text')).length >= 2 && l.some((e) => e.path.startsWith('/text-to-speech')) && l.some((e) => e.path.startsWith('/v1/text-to-speech/')) ? l : null; }, 60000);
ok(!!log1, 'utterances were transcribed and both voice services were used');
const L = log1 ?? (await fakeLog());
const stt = L.filter((e) => e.path.startsWith('/v1/speech-to-text'));
ok(stt.length > 0 && stt.every((e) => e.form?.hasFile && e.form?.model === 'scribe_v2' && e.form?.lang === 'auto' && e.key === 'test-eleven'), `ElevenLabs speech-to-text: audio file, scribe_v2, language auto-detected, server-side key (${stt.length} calls)`);
ok(!L.some((e) => e.path.startsWith('/speech-to-text')), 'Sarvam listening not used while ElevenLabs works');
const sv = L.filter((e) => e.path.startsWith('/text-to-speech'));
const el = L.filter((e) => e.path.startsWith('/v1/text-to-speech/'));
ok(sv.length > 0 && sv.every((e) => e.json.speaker === 'rohan' && e.key === 'test-sarvam'), `Byte speaks with Sarvam voice "rohan" (${sv.length})`);
ok(el.length > 0 && el.every((e) => /\/v1\/text-to-speech\/EL_A/.test(e.path) && e.key === 'test-eleven' && e.json.model_id), `Nova speaks with ElevenLabs voice EL_A (${el.length})`);
ok(sv.some((e) => e.json.language_code === 'en-IN') , 'English sentence answered in English');
const hindiReply = await until(async () => (await fakeLog()).some((e) => (e.path.startsWith('/text-to-speech') && e.json.language_code === 'hi-IN') || (e.path.startsWith('/v1/text-to-speech/') && /hi-IN/.test(e.json.text))), 40000);
ok(!!hindiReply, 'Hindi sentence answered in Hindi');
// the clips reach both phones and the bot's face rises while it talks
for (const [tag, p] of [['host', host], ['ana', ana]]) {
  ok(await until(() => p.evaluate(() => (window.__voiceEvents?.() ?? []).some((x) => /^bot .* says/.test(x.e))), 30000), `${tag}: received a bot clip`);
}
ok(await until(() => host.evaluate(() => !!document.querySelector('.voice-cast-slot.is-up img[src*="/bots/"]')), 30000), 'a bot portrait rises while its clip plays');
// muted: nothing more is sent
for (const p of [host, ana]) await p.click('header button[aria-label="Mute"]');
await sleep(2500);
const before = (await fakeLog()).filter((e) => /speech-to-text/.test(e.path)).length;
await sleep(7000);
const after = (await fakeLog()).filter((e) => /speech-to-text/.test(e.path)).length;
ok(after === before, `muted phones send nothing for the bots to hear (${before} -> ${after})`);
const real = errors.filter((e) => !/favicon|404|net::ERR|WebSocket/.test(e));
ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.slice(0, 3).join(' / ') : ''));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close(); process.exit(fails ? 1 : 0);
