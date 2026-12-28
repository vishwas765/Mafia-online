// Voice reliability stress test (HANDOFF "Verification"). 4 phones, fake mics, test build only.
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

// ---------- setup: host on a phone + 3 players ----------
const host = await phone('host');
await host.goto(BASE + '/host', { waitUntil: 'load', timeout: 30000 });
await host.fill('#host-name', 'Vishwas');
await host.click('text=Open the room and sit down');
await host.waitForURL(/\/play\/[A-Z]{4}/, { timeout: 20000 });
const code = host.url().split('/').pop();
const [ana, rohan, meera] = await Promise.all(['Ananya', 'Rohan', 'Meera'].map(phone));
for (const p of [ana, rohan, meera]) {
  await p.goto(`${BASE}/play/${code}`, { waitUntil: 'load', timeout: 30000 });
  await p.fill('#name', p.tag); await p.click('text=Join the game');
  await p.waitForSelector(`text=You’re in, ${p.tag}`, { timeout: 20000 });
}
log('room', code);

// ---------- Leave while still connecting (the server holds join replies: VOICE_TEST_JOIN_DELAY_MS) ----------
const members = (p) => p.evaluate(() => (window.__voiceMembers?.() ?? []).map((m) => m.name));
await meera.click('button[aria-label="Join"]');
await meera.waitForSelector('button[aria-controls="voice-panel"]', { timeout: 10000 });
ok((await meera.locator('button[aria-controls="voice-panel"]').innerText()).includes('Connecting'), 'join shows Connecting while the server holds the reply');
await meera.click('button[aria-controls="voice-panel"]');
await meera.click('#voice-panel button[aria-label="Leave"]');
await sleep(6000); // past the held reply: a late admission must be undone
const serverSaysMeera = (await members(host)).includes('Meera');
ok(!serverSaysMeera && (await meera.locator('button[aria-label="Join"]').count()) === 1 && (await meera.evaluate(() => document.querySelectorAll('audio').length)) === 0, 'Leave during connecting: server has no session for Meera, no audio, back to Join');

// ---------- simultaneous join of three, then a late joiner ----------
const joinT0 = Date.now();
await Promise.all([host, ana, rohan].map((p) => p.click('button[aria-label="Join"]')));
await sleep(4000);
await meera.click('button[aria-label="Join"]');
all = [host, ana, rohan, meera];
ok(await stage('12 links after simultaneous join + late joiner', () => linksOk(), 45000), 'simultaneous join + late joiner: everyone linked once');
// exactly one admission per phone for this first join (Codex: "joined 6 then joined 7" with no drop)
const admissions = await Promise.all(all.map((p) => p.evaluate((t0) => (window.__voiceEvents?.() ?? []).filter((x) => x.t >= t0 && /^joined /.test(x.e)).length, joinT0)));
ok(admissions.every((n) => n === 1), `one voice admission per phone on the initial join (${admissions.join(',')})`);
ok(await stage('audio in all 12 directions (lobby)', () => audioOk(), 30000), 'lobby: sent, received, decoded, non-silent, playing on all 12');

// speaker highlight, recorded continuously
for (const p of all) await p.click('button[aria-controls="voice-panel"]');
for (const p of all) await p.evaluate(() => {
  window.__heard = new Set();
  const grab = () => document.querySelectorAll('#voice-panel li').forEach((li) => { if (li.textContent.includes('talking')) window.__heard.add(li.textContent.split(',')[0].slice(1)); });
  window.__obs = new MutationObserver(grab); window.__obs.observe(document.body, { subtree: true, childList: true, characterData: true });
});
let heard = [];
await stage('speaker highlight', async () => {
  heard = await Promise.all(all.map((p) => p.evaluate(() => [...window.__heard].filter((n) => n !== 'You'))));
  return heard.every((s) => s.length >= 2) || heard.map((s) => s.length).join(',');
}, 30000);
ok(heard.every((s) => s.length >= 2), 'every phone highlights other speakers');
for (const p of all) await p.keyboard.press('Escape');

// ---------- personal mute: Ananya silent to all, then back ----------
await ana.click('header button[aria-label="Mute"]');
await sleep(1500);
ok(await stage('Ananya muted: silent to all', () => audioOk((i, j) => all[i] !== ana), 30000), 'personal mute silences Ananya; everyone else still flows');
await ana.click('header button[aria-label="Mute"]');

// ---------- host mute: Rohan silenced by the host, can still hear ----------
await host.click('button[aria-controls="voice-panel"]');
await host.click('#voice-panel button[aria-label="Mute Rohan"]');
await sleep(1500);
const rohanSees = await rohan.locator('header button[aria-label="Muted by host"]').count();
ok(rohanSees === 1, 'Rohan sees "Muted by host"');
await rohan.click('header button[aria-label="Muted by host"]', { force: true }); // tries to unmute himself (the button is aria-disabled)
await sleep(800);
ok((await rohan.locator('header button[aria-label="Muted by host"]').count()) === 1, 'self-unmute attempt under host mute does nothing');
await rohan.keyboard.press('Escape');
ok(await stage('host-muted Rohan: silent, still hears', () => audioOk((i) => all[i] !== rohan), 30000), 'host mute: nobody hears Rohan, he hears everyone; self-unmute impossible');
await host.click('#voice-panel button[aria-label="Unmute Rohan"]');
await host.keyboard.press('Escape');
ok(await stage('Rohan unmuted by host', () => audioOk(), 30000), 'host unmute: Rohan heard again');

// ---------- a real drop: Rohan ----------
const rohanId = await idOf(rohan);
let t = await host.evaluate(() => Date.now());
await rohan.evaluate(() => window.__dropSocket());
ok(await stage('fresh two-way links after drop', () => linksOk([rohanId], t), 60000), 'drop: Rohan back by himself with fresh links both ways');
ok(await stage('audio after drop', () => audioOk(), 30000), 'drop: audio on all 12');

// ---------- refresh: Meera ----------
const meeraId = await idOf(meera);
t = await host.evaluate(() => Date.now());
await meera.reload({ waitUntil: 'load', timeout: 30000 });
await meera.waitForSelector('text=You’re in, Meera', { timeout: 20000 });
await meera.click('button[aria-label="Join"]');
ok(await stage('fresh links after refresh', () => linksOk([meeraId], t), 60000), 'refresh: Meera rejoins with fresh links both ways');
ok(await stage('audio after refresh', () => audioOk(), 30000), 'refresh: audio on all 12');

// ---------- night: no role indicators, town silent; then discussion ----------
await host.click('.dp-cta');
for (const p of all) {
  const card = p.locator('[aria-label^="Your character card"]');
  await card.waitFor({ timeout: 20000 });
  const box = await card.boundingBox();
  await p.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await p.mouse.down(); await sleep(1500); await p.mouse.up();
  await p.click('text=I know my character', { timeout: 5000 });
}
await host.waitForSelector('text=Night 1', { timeout: 20000 });
await sleep(2500);
const nightLinks = await Promise.all(all.map(async (p) => (await dbg(p)).map((c) => c.id + ':' + c.born).sort().join(',')));
// what the top bar says on each phone, sampled for 5 s: never a name, never moving bars
const tops = all.map(() => new Set());
for (let k = 0; k < 10; k++) {
  for (const [i, p] of all.entries()) tops[i].add(await p.evaluate(() => {
    const pill = document.querySelector('button[aria-controls="voice-panel"]');
    return (pill?.textContent ?? '') + '|' + (document.querySelector('.voice-bars.is-live') ? 'LIVE' : '');
  }));
  await sleep(500);
}
const topTexts = tops.map((s) => [...s]);
ok(topTexts.every((list) => list.every((x) => /\d+ in voice/.test(x) && !x.includes('LIVE'))), 'night: every phone shows only "N in voice", no names, no moving bars');
ok(await stage('night audio continues', () => audioOk(), 30000), 'night: voice continues on all 12 directions (request 04)');
for (const p of all) { const btn = p.locator('button.choice'); if (await btn.count()) { await btn.first().click(); await p.locator('main button.btn-gold').last().click(); } }
await host.waitForSelector('text=Dawn', { timeout: 90000 });
await host.click('text=Start the discussion');
await host.waitForSelector('text=Discuss', { timeout: 20000 });
await sleep(1500);
const alive = await Promise.all(all.map((p) => p.evaluate(() => !document.body.textContent.includes('You’re out'))));
const dayLinks = await Promise.all(all.map(async (p) => (await dbg(p)).map((c) => c.id + ':' + c.born).sort().join(',')));
ok(dayLinks.every((x, i) => x === nightLinks[i]), 'night to discussion: the same links, nothing rebuilt or rejoined');
ok(await stage('discussion audio', () => audioOk((i, j) => alive[i] || !alive[j]), 30000), `discussion: voices back (alive: ${alive.join(',')})`);

// ---------- second drop, during the day: Ananya ----------
const anaId = await idOf(ana);
t = await host.evaluate(() => Date.now());
await ana.evaluate(() => window.__dropSocket());
ok(await stage('fresh links after second drop', () => linksOk([anaId], t), 60000), 'second drop: Ananya back by herself, fresh links both ways');
ok(await stage('audio after second drop', () => audioOk((i, j) => alive[i] || !alive[j]), 30000), 'second drop: audio flows again');

// ---------- a second night, if the game goes on ----------
await host.click('text=Go to the vote');
await sleep(1500);
for (const p of all) {
  const btn = p.locator('button.choice');
  if (await btn.count()) { await btn.first().click(); const go = p.locator('main button.btn-gold').last(); if (await go.count()) await go.click(); }
}
await sleep(3000);
if (await host.locator('text=Close the vote').count()) await host.click('text=Close the vote');
await sleep(2500);
if (await host.locator('text=Night falls').count()) {
  await host.click('text=Night falls');
  await host.waitForSelector('text=Night 2', { timeout: 20000 });
  await sleep(2500);
  const alive2 = await Promise.all(all.map((p) => p.evaluate(() => !document.body.textContent.includes('You’re out'))));
  ok(await stage('second night audio', () => audioOk((i, j) => alive2[i] || !alive2[j]), 30000), `second night: voice continues (alive: ${alive2.join(',')})`);
} else log('  (game ended after the vote: no second night this run)');

// ---------- Leave: no stale voice anywhere ----------
await meera.click('button[aria-controls="voice-panel"]');
await meera.click('#voice-panel button[aria-label="Leave"]');
await sleep(3000);
const left = await Promise.all([host, ana, rohan].map(async (p) => (await dbg(p)).some((c) => c.id === meeraId)));
ok(left.every((x) => !x) && (await meera.evaluate(() => document.querySelectorAll('audio').length)) === 0 && !(await members(host)).includes('Meera'), 'Leave: server and phones drop Meera, she has no audio left');

const real = errors.filter((e) => !/favicon|404|net::ERR|WebSocket|ERR_INTERNET/.test(e));
ok(real.length === 0, 'no page errors' + (real.length ? ': ' + real.slice(0, 4).join(' / ') : ''));
log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close();
process.exit(fails ? 1 : 0);
