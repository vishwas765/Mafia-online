// The mic is lost and cannot come back; Retry mic brings it back without dropping the call. Test build only.
import { chromium } from 'playwright-core';
const BASE = process.env.BASE ?? 'http://localhost:3123';
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
let fails = 0;
const ok = (c, m) => { log(c ? 'ok  ' : 'FAIL', m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const phone = async (tag) => {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'] });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.on('console', (m) => m.type() === 'error' && errors.push(`${tag}: ${m.text()}`));
  p.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
  p.tag = tag;
  return p;
};
const dbg = (p) => p.evaluate(() => window.__voiceDebug?.() ?? []);
const stats = (p) => p.evaluate(() => window.__voiceStats?.() ?? []);
let all = [];
async function stage(name, check, limit = 60000) {
  log('stage:', name);
  const start = Date.now(); let last = 0, r;
  for (;;) {
    r = await check();
    if (r === true) { log(`  done in ${((Date.now() - start) / 1000).toFixed(1)}s`); return true; }
    if (Date.now() - last > 10000) { last = Date.now(); log('  progress:', typeof r === 'string' ? r : JSON.stringify(r)); }
    if (Date.now() - start > limit) {
      log('  TIMEOUT:', typeof r === 'string' ? r : JSON.stringify(r));
      for (const p of all) log('   ', p.tag, JSON.stringify(await dbg(p)));
      return false;
    }
    await sleep(1000);
  }
}
const idOf = async (p) => p.evaluate(() => window.__voiceDebug?.()?.[0]?.me ?? null);

/** Every phone holds exactly one connected link to each of the others, none older than `since` for `fresh` ids. */
async function linksOk(fresh = [], since = 0) {
  const d = await Promise.all(all.map(dbg));
  const ids = await Promise.all(all.map(idOf));
  const bad = [];
  for (const [i, p] of all.entries()) {
    for (const [j, q] of all.entries()) {
      if (i === j) continue;
      const l = d[i].filter((c) => c.id === ids[j]);
      if (l.length !== 1) bad.push(`${p.tag}->${q.tag} x${l.length}`);
      else if (l[0].conn !== 'connected') bad.push(`${p.tag}->${q.tag} ${l[0].conn}`);
      else if ((fresh.includes(ids[i]) || fresh.includes(ids[j])) && l[0].born < since) bad.push(`${p.tag}->${q.tag} stale`);
    }
    const audios = await all[i].evaluate(() => document.querySelectorAll('audio').length);
    if (audios !== d[i].length) bad.push(`${p.tag} ${audios} audio elements for ${d[i].length} links`);
  }
  if (ids.some((x) => !x)) bad.push('a phone has no links');
  return bad.length === 0 || bad.join('; ');
}

/**
 * Audio really flows in every allowed direction: sender's outbound bytes grow, receiver's inbound
 * bytes and decoded samples grow, the receiver saw non-silent audio and is playing.
 * allowed(i, j): may phone i be heard by phone j right now?
 */
async function audioOk(allowed = () => true) {
  const ids = await Promise.all(all.map(idOf));
  const s0 = await Promise.all(all.map(stats));
  let maxLevel = all.map(() => ({}));
  for (let k = 0; k < 8; k++) {
    await sleep(500);
    const s = await Promise.all(all.map(stats));
    s.forEach((list, j) => list.forEach((x) => (maxLevel[j][x.id] = Math.max(maxLevel[j][x.id] ?? 0, x.level))));
  }
  const s1 = await Promise.all(all.map(stats));
  const bad = [];
  for (const [i] of all.entries()) for (const [j] of all.entries()) {
    if (i === j) continue;
    const out0 = s0[i].find((x) => x.id === ids[j]), out1 = s1[i].find((x) => x.id === ids[j]);
    const in0 = s0[j].find((x) => x.id === ids[i]), in1 = s1[j].find((x) => x.id === ids[i]);
    if (!out1 || !in1 || !out0 || !in0) { bad.push(`${all[i].tag}->${all[j].tag} missing`); continue; }
    const sent = out1.sent > out0.sent, got = in1.bytes > in0.bytes, dec = in1.samples > in0.samples;
    const loud = (maxLevel[j][ids[i]] ?? 0) > 0.001;
    if (allowed(i, j)) {
      if (!(sent && got && dec && loud && in1.playing && !in1.muted)) bad.push(`${all[i].tag}->${all[j].tag} sent:${sent} got:${got} dec:${dec} loud:${loud} play:${in1.playing} unmuted:${!in1.muted}`);
    } else if (loud) bad.push(`${all[i].tag}->${all[j].tag} should be silent but is heard`);
  }
  return bad.length === 0 || bad.join('; ');
}


const fakeMic = (p) => p.addInitScript(() => {
  window.__tracks = []; window.__failMic = false;
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (window.__failMic) throw new DOMException('Could not start audio source', 'NotReadableError');
    const s = await real(c); s.getAudioTracks().forEach((t) => window.__tracks.push(t)); return s;
  };
});
const host = await phone('host'); await fakeMic(host);
await host.goto(BASE + '/host', { waitUntil: 'load' });
await host.fill('#host-name', 'Vishwas'); await host.click('text=Open the room and sit down');
await host.waitForURL(/\/play\/[A-Z]{4}/);
const code = host.url().split('/').pop();
const ana = await phone('Ananya'); await fakeMic(ana);
await ana.goto(`${BASE}/play/${code}`, { waitUntil: 'load' });
await ana.fill('#name', 'Ananya'); await ana.click('text=Join the game'); await ana.waitForSelector('text=You’re in, Ananya');
all = [host, ana];
for (const p of all) await p.click('button[aria-label="Join"]');
ok(await stage('2 links', () => linksOk(), 30000), 'both linked');
ok(await stage('audio both ways', () => audioOk(), 30000), 'audio both ways');
const before = (await dbg(ana)).map((c) => c.id + ':' + c.born).join();
// the phone takes the mic away and won't give it back
await ana.evaluate(() => { window.__failMic = true; window.__tracks.forEach((t) => t.stop()); });
await ana.click('button[aria-controls="voice-panel"]');
const retry = ana.getByRole('button', { name: 'Retry mic' });
ok(await retry.waitFor({ timeout: 20000 }).then(() => true, () => false), 'mic lost: Ananya sees Retry mic');
ok(await stage('call stays open, Ananya still hears', () => audioOk((i, j) => i === 0 && j === 1), 30000), 'mic lost: the call stays open and Ananya still hears the host');
ok((await dbg(ana)).map((c) => c.id + ':' + c.born).join() === before, 'mic lost: links not rebuilt');
// the mic is free again; Retry mic
await ana.evaluate(() => { window.__failMic = false; });
await retry.click();
ok(await retry.waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false), 'Retry mic: the problem clears');
ok(await stage('audio both ways after retry', () => audioOk(), 30000), 'Retry mic: the host hears Ananya again');
const real = errors.filter((e) => !/favicon|404|net::ERR|WebSocket|ERR_INTERNET|NotReadableError|Could not start/.test(e));
ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.slice(0, 4).join(' / ') : ''));
log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close();
process.exit(fails ? 1 : 0);
