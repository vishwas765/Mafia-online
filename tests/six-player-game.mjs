// Six phones, two mafia, the full game UI through night two (HANDOFF final check 4). Test build only.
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


// browser long tasks and socket drops, recorded on every phone
const watchPage = (p) => p.addInitScript(() => {
  window.__long = [];
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([Math.round(performance.now()), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true }); } catch {}
});
// server event-loop lag, seen from outside: how long /healthz takes, every 500 ms
const lag = []; let lagOn = true;
(async () => { while (lagOn) { const t = Date.now(); try { await fetch(BASE + '/healthz'); } catch {} lag.push([Date.now() - T0, Date.now() - t]); await sleep(500); } })();
const mark = {}; const at = (k) => { mark[k] = Date.now() - T0; log('mark', k); };

const host = await phone('host'); await watchPage(host);
await host.goto(BASE + '/host', { waitUntil: 'load', timeout: 30000 });
await host.fill('#host-name', 'Vishwas');
await host.click('text=Open the room and sit down');
await host.waitForURL(/\/play\/[A-Z]{4}/, { timeout: 20000 });
const code = host.url().split('/').pop();
const others = await Promise.all(['Ananya', 'Rohan', 'Meera', 'Jay', 'Ria'].map(phone));
for (const p of others) {
  await watchPage(p);
  await p.goto(`${BASE}/play/${code}`, { waitUntil: 'load', timeout: 30000 });
  await p.fill('#name', p.tag); await p.click('text=Join the game');
  await p.waitForSelector(`text=You’re in, ${p.tag}`, { timeout: 20000 });
}
all = [host, ...others];
// two mafia
await host.locator('fieldset:has-text("How many mafia?") label').filter({ hasText: /^2$/ }).click();
await sleep(800);
ok((await host.locator('fieldset:has-text("How many mafia?") label.bg-ivory').innerText()).trim() === '2', 'host set two mafia');

const joinT0 = Date.now();
for (const p of all) { await p.click('button[aria-label="Join"]'); await sleep(400); }
ok(await stage('30 links, six phones', () => linksOk(), 90000), 'lobby: every phone linked once to the other five');
const admissions = async () => Promise.all(all.map((p) => p.evaluate((t0) => (window.__voiceEvents?.() ?? []).filter((x) => x.t >= t0 && /^joined /.test(x.e)).length, joinT0)));
ok((await admissions()).every((n) => n === 1), `one voice admission per phone (${(await admissions()).join(',')})`);
ok(await stage('audio in all 30 directions (lobby)', () => audioOk(), 45000), 'lobby: audio on all 30 directions');
const born = async () => Promise.all(all.map(async (p) => (await dbg(p)).map((c) => c.id + ':' + c.born).sort().join(',')));
const lobbyLinks = await born();

// ---------- reveal: the moment Codex saw ping timeouts ----------
at('reveal-start');
await host.click('.dp-cta');
for (const p of all) {
  const card = p.locator('[aria-label^="Your character card"]');
  await card.waitFor({ timeout: 30000 });
  const box = await card.boundingBox();
  await p.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await p.mouse.down(); await sleep(1500); await p.mouse.up();
  await p.click('text=I know my character', { timeout: 8000 });
}
await host.waitForSelector('text=Night 1', { timeout: 30000 });
at('night1');
await sleep(2500);
const cues = async () => {
  const seen = all.map(() => new Set());
  for (let k = 0; k < 8; k++) {
    for (const [i, p] of all.entries()) seen[i].add(await p.evaluate(() => {
      const pill = document.querySelector('button[aria-controls="voice-panel"]');
      return (pill?.textContent ?? '') + '|' + (document.querySelector('.voice-bars.is-live') ? 'LIVE' : '') + (document.querySelector('.voice-cast-slot.is-up') ? 'RISE' : '');
    }));
    await sleep(500);
  }
  return seen.map((s) => [...s]);
};
const n1 = await cues();
ok(n1.every((l) => l.every((x) => /\d+ in voice/.test(x) && !/LIVE|RISE/.test(x))), 'night 1: no names, no moving bars, no rising portraits on any phone');
ok(await stage('night 1 audio', () => audioOk(), 45000), 'night 1: audio on all 30 directions');
ok((await born()).every((x, i) => x === lobbyLinks[i]), 'lobby to night 1: the same links (none rebuilt through reveal)');
for (const p of all) { const btn = p.locator('button.choice'); if (await btn.count()) { await btn.first().click(); await p.locator('main button.btn-gold').last().click(); } }
await host.waitForSelector('text=Dawn', { timeout: 120000 });
at('dawn');
await host.click('text=Start the discussion');
await host.waitForSelector('text=Discuss', { timeout: 30000 });
await sleep(2000);
const alive = await Promise.all(all.map((p) => p.evaluate(() => !document.body.textContent.includes('You’re out'))));
ok(await stage('discussion audio', () => audioOk((i, j) => alive[i] || !alive[j]), 45000), `discussion: hearing rules hold (alive: ${alive.join(',')})`);
ok((await born()).every((x, i) => x === lobbyLinks[i]), 'night 1 to discussion: the same links');
const deadFaces = await host.evaluate(() => document.querySelectorAll('.voice-cast-slot.is-dead').length);
ok(deadFaces === alive.filter((a) => !a).length, `voice strip greys every eliminated player (${deadFaces})`);

// ---------- vote with nobody voting, then night 2 ----------
const hostSays = async () => (await host.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300);
await host.getByRole('button', { name: 'Go to the vote' }).click();
await host.getByRole('button', { name: 'Close the vote' }).waitFor({ timeout: 20000 }).catch(async () => log('  vote screen:', await hostSays()));
await host.getByRole('button', { name: 'Close the vote' }).click();
await host.getByRole('button', { name: /Night falls|See who won/ }).waitFor({ timeout: 20000 }).catch(async () => log('  result screen:', await hostSays()));
if (await host.getByRole('button', { name: 'Night falls' }).count()) {
  await host.getByRole('button', { name: 'Night falls' }).click();
  await host.waitForSelector('text=Night 2', { timeout: 30000 });
  at('night2');
  await sleep(2500);
  const alive2 = await Promise.all(all.map((p) => p.evaluate(() => !document.body.textContent.includes('You’re out'))));
  const n2 = await cues();
  ok(n2.every((l) => l.every((x) => /\d+ in voice/.test(x) && !/LIVE|RISE/.test(x))), 'night 2: no role cues on any phone');
  ok(await stage('night 2 audio', () => audioOk((i, j) => alive2[i] || !alive2[j]), 45000), `night 2: voice continues (alive: ${alive2.join(',')})`);
  ok((await born()).every((x, i) => x === lobbyLinks[i]), 'through night 2: the same links, nothing rebuilt');
  ok((await admissions()).every((n) => n === 1), `still one admission per phone at night 2 (${(await admissions()).join(',')})`);
} else { log('  NOT REACHED: the game did not offer night 2:', await hostSays()); fails++; }

// ---------- diagnostics ----------
lagOn = false;
const drops = await Promise.all(all.map((p) => p.evaluate(() => (window.__voiceEvents?.() ?? []).filter((x) => /disconnect|ping timeout|reconnect/i.test(x.e)).map((x) => x.e))));
all.forEach((p, i) => log('  drops', p.tag, JSON.stringify(drops[i])));
ok(drops.every((d) => d.length === 0), 'no socket drops or ping timeouts on any phone');
const longs = await Promise.all(all.map((p) => p.evaluate(() => window.__long)));
all.forEach((p, i) => { const l = longs[i]; log('  long tasks', p.tag, 'count', l.length, 'max ms', Math.max(0, ...l.map((x) => x[1])), 'total ms', l.reduce((a, x) => a + x[1], 0)); });
const lagAround = (k) => { const m = mark[k]; if (m == null) return '-'; const w = lag.filter(([t]) => t >= m - 2000 && t <= m + 8000).map((x) => x[1]); return `max ${Math.max(0, ...w)}ms`; };
log('  server /healthz latency: overall max', Math.max(0, ...lag.map((x) => x[1])), 'ms; around reveal', lagAround('reveal-start'), '; night1', lagAround('night1'), '; dawn', lagAround('dawn'), '; night2', lagAround('night2'));
const real = errors.filter((e) => !/favicon|404|net::ERR|WebSocket|ERR_INTERNET/.test(e));
ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.slice(0, 4).join(' / ') : ''));
log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close();
process.exit(fails ? 1 : 0);
