// Accounts: profile rules, merge, and static security checks on the new code.
// Run: node --test tools/account_check.mjs   (Node 22+, no installs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blank, strictProfile, mergeProfiles, profileBytes, MAX_PROFILE_BYTES } from '../js/core/profile.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NEW_FILES = ['js/core/account.js', 'js/core/sync.js', 'js/core/profile.js', 'js/ui/account.js', 'server/worker.js'];

test('strictProfile: known fields only, typed, capped, idempotent', () => {
  const hostile = JSON.parse(`{"__proto__":{"polluted":1},"constructor":{"x":1},"xp":"1e99","callsign":"<img src=x onerror=1>",
    "settings":{"sound":"yes","cbSafe":true},"streak":{"count":"<b>","best":-5,"last":"2026-12-20<script>","freezes":99,"frozenDays":["2026-12-01","bad"]},
    "daily":{"2026-12-20":{"done":true,"score":99,"grid":"<b>🟩⬜"},"x":{"score":1}},"missions":{"w1-1":{"stars":"3"},"<b>":{"stars":3}},
    "evaluations":[{"date":"2026-12-01","level":"<b>","total":55,"levelName":"<i>Hawk</i>","calib":{"sureAcc":2,"sureN":4}}],
    "seen":[1,"ok",{"a":1}],"evalInProgress":{"huge":true},"extra":"${'x'.repeat(100)}"}`);
  const s = strictProfile(hostile);
  const j = JSON.stringify(s);
  assert.ok(!/[<>]/.test(j), j);
  assert.equal(({}).polluted, undefined);
  assert.equal(s.xp, 1e9);
  assert.equal(s.callsign, 'img srcx onerr');
  assert.deepEqual(s.settings, { sound: true, haptics: true, cbSafe: true, reduceMotion: false });
  assert.deepEqual(s.streak, { count: 0, best: 0, last: null, freezes: 2, frozenDays: ['2026-12-01'] });
  assert.deepEqual(Object.keys(s.daily), ['2026-12-20']);
  assert.equal(s.daily['2026-12-20'].score, 20);
  assert.equal(s.daily['2026-12-20'].grid, '🟩⬜');
  assert.deepEqual(Object.keys(s.missions), ['w1-1']);
  assert.equal(s.evaluations[0].level, 1);
  assert.equal(s.evaluations[0].calib.sureAcc, 1);
  assert.deepEqual(s.seen, ['ok']);
  assert.equal(s.evalInProgress, null);
  assert.ok(!('extra' in s) && !('constructor' in s && s.constructor !== Object));
  assert.deepEqual(strictProfile(s), s, 'idempotent');
  for (const junk of [null, 5, 'x', [], undefined]) assert.deepEqual(Object.keys(strictProfile(junk)), Object.keys(blank()));
});

test('strictProfile keeps a real profile intact', () => {
  const p = { ...blank(), xp: 1234, callsign: 'Sharp Koala', streak: { count: 4, best: 9, last: '2026-12-21', freezes: 1, frozenDays: [] },
    activity: { '2026-12-20': 3, '2026-12-21': 2 }, missions: { 'w1-1': { stars: 3, best: 6, plays: 2 } },
    daily: { '2026-12-21': { done: true, score: 5, total: 6, grid: '🟩🟩🟩🟩🟩⬜' } },
    drills: { flicker: { best: 4, plays: 7, fastest: 2300 }, radar: { best: 6, plays: 2 } }, medals: { streak3: 1797800000000 },
    evaluations: [{ date: '2026-12-10', level: 5, total: 48, levelName: 'Spotter', dprime: 1.25, practice: false, v: 2, skills: { memory: 10, detail: 9, spatial: 10, change: 9, discipline: 10 }, calib: { sureAcc: 0.8, unsureAcc: 0.5, sureN: 10, unsureN: 2 } }],
    stats: { runs: 40, questions: 300, correct: 220, perfect: 5, flickerBestMs: 2300, spanBest: 6 }, unlockSeen: { daily: true } };
  const s = strictProfile(p);
  for (const k of ['xp', 'callsign', 'streak', 'activity', 'missions', 'daily', 'drills', 'medals', 'stats', 'unlockSeen']) assert.deepEqual(s[k], p[k], k);
  assert.deepEqual(s.evaluations, p.evaluations);
});

test('merge never loses progress from either copy', () => {
  const phone = { ...blank(), xp: 500, callsign: 'Phone', settings: { sound: false, haptics: true, cbSafe: false, reduceMotion: false },
    streak: { count: 2, best: 5, last: '2026-12-21', freezes: 1, frozenDays: [] }, activity: { '2026-12-20': 1, '2026-12-21': 2 },
    missions: { a: { stars: 2, best: 4, plays: 3 }, b: { stars: 1, best: 2, plays: 1 } }, daily: { '2026-12-21': { done: true, score: 4, total: 6 } },
    drills: { flicker: { best: 3, plays: 2, fastest: 3000 } }, medals: { m1: 200 }, stats: { runs: 10, questions: 60, correct: 40, perfect: 1, flickerBestMs: 3000, spanBest: 4 } };
  const cloud = { ...blank(), xp: 900, callsign: 'Cloud', streak: { count: 6, best: 6, last: '2026-12-19', freezes: 2, frozenDays: ['2026-12-10'] },
    activity: { '2026-12-19': 4, '2026-12-21': 1 }, missions: { a: { stars: 3, best: 3, plays: 1 }, c: { stars: 2, best: 5, plays: 1 } },
    daily: { '2026-12-19': { done: true, score: 6, total: 6 }, '2026-12-21': { done: false, started: true, score: 0 } },
    drills: { flicker: { best: 5, plays: 1, fastest: 2500 }, kim: { best: 3, plays: 1 } }, medals: { m1: 100, m2: 300 },
    stats: { runs: 30, questions: 200, correct: 150, perfect: 3, flickerBestMs: 2500, spanBest: 3 }, rating: { memory: 70, detail: 60, spatial: 50, change: 40, discipline: 30 } };
  const m = mergeProfiles(phone, cloud);
  assert.equal(m.xp, 900);
  assert.equal(m.callsign, 'Phone');
  assert.equal(m.settings.sound, false, 'this phone keeps its own settings');
  assert.equal(m.streak.last, '2026-12-21'); assert.equal(m.streak.count, 2); assert.equal(m.streak.best, 6);
  assert.deepEqual(m.activity, { '2026-12-19': 4, '2026-12-20': 1, '2026-12-21': 2 });
  assert.deepEqual(m.missions, { a: { stars: 3, best: 4, plays: 3 }, b: { stars: 1, best: 2, plays: 1 }, c: { stars: 2, best: 5, plays: 1 } });
  assert.equal(m.daily['2026-12-21'].score, 4); assert.equal(m.daily['2026-12-21'].done, true);
  assert.equal(m.daily['2026-12-19'].score, 6);
  assert.deepEqual(m.drills.flicker, { best: 5, plays: 2, fastest: 2500 }); assert.deepEqual(m.drills.kim, { best: 3, plays: 1 });
  assert.deepEqual(m.medals, { m1: 100, m2: 300 });
  assert.equal(m.stats.runs, 30); assert.equal(m.stats.flickerBestMs, 2500); assert.equal(m.stats.spanBest, 4);
  assert.equal(m.rating.memory, 70, 'ratings from the copy with more runs');
  // the later streak wins even when it is shorter; an equal day keeps the longer count
  assert.equal(mergeProfiles({ streak: { count: 1, best: 1, last: '2026-12-22' } }, cloud).streak.count, 1);
  assert.equal(mergeProfiles({ streak: { count: 1, best: 1, last: '2026-12-19' } }, cloud).streak.count, 6);
  // merging with an empty account (first sign-in) or an empty phone (cleared browser) keeps everything
  const s = strictProfile(phone);
  const withEmpty = mergeProfiles(phone, blank());
  for (const k of ['xp', 'streak', 'activity', 'missions', 'daily', 'drills', 'medals', 'stats']) assert.deepEqual(withEmpty[k], s[k], k);
  const restored = mergeProfiles(blank(), phone);
  for (const k of ['xp', 'activity', 'missions', 'daily', 'drills', 'medals', 'stats']) assert.deepEqual(restored[k], s[k], k);
  assert.deepEqual(restored.streak.last, '2026-12-21'); assert.equal(restored.streak.count, 2);
  // hostile remote copy can't inject anything
  const evil = mergeProfiles(phone, { daily: { '2026-12-22': { done: true, score: 3, grid: '<img onerror=1>' } }, missions: { '__proto__': { stars: 3 } } });
  assert.ok(!JSON.stringify(evil).includes('<'));
  assert.equal(Object.getPrototypeOf(evil.missions), Object.prototype);
});

test('a heavy real profile still fits the size cap', () => {
  const p = blank();
  for (let i = 0; i < 400; i++) { const d = new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10); p.activity[d] = 5; p.daily[d] = { done: true, score: 5, total: 6, grid: '🟩🟩🟩🟩🟩⬜' }; }
  for (let i = 0; i < 60; i++) p.missions[`w${i}`] = { stars: 3, best: 6, plays: 20 };
  for (let i = 0; i < 200; i++) p.seen.push(`level-${i}-seed-abcdef`);
  for (let i = 0; i < 24; i++) p.evaluations.push({ date: '2026-12-01', level: 5, total: 50, skills: { memory: 10, detail: 10, spatial: 10, change: 10, discipline: 10 } });
  assert.ok(profileBytes(strictProfile(p)) < MAX_PROFILE_BYTES, String(profileBytes(strictProfile(p))));
});

test('CSP: only this site, plus the accounts API origin once it is set', async () => {
  const html = read('index.html');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((x) => x[0]).map(([k, ...v]) => [k, v]));
  const { API } = await import('../js/config.js');
  const want = API.base ? ["'self'", new URL(API.base).origin] : ["'self'"];
  assert.deepEqual(dir['connect-src'], want);
  assert.deepEqual(dir['img-src'], ["'self'", 'data:']);
  for (const k of ['script-src', 'font-src', 'media-src', 'worker-src', 'manifest-src']) assert.deepEqual(dir[k], ["'self'"], k);
  assert.deepEqual(dir['default-src'], ["'self'"]); assert.deepEqual(dir['object-src'], ["'none'"]);
  assert.deepEqual(dir['form-action'], ["'none'"]); assert.deepEqual(dir['base-uri'], ["'none'"]);
  assert.ok(!dir['frame-src'] && !dir['child-src'], 'no frames for sign-in');
  assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no third-party scripts');
  if (API.base) assert.match(API.base, /^https:\/\/[a-z0-9.-]+$/i);
});

test('network: only core/account.js talks to the network, only to the API, without cookies', () => {
  for (const f of NEW_FILES.filter((x) => x.startsWith('js/')).concat(['js/main.js', 'js/ui/hq.js', 'js/ui/modes.js', 'js/ui/rewards.js'])) {
    const src = read(f);
    if (f === 'js/core/account.js') {
      assert.equal((src.match(/\bfetch\(/g) || []).length, 1);
      assert.match(src, /fetch\(API\.base \+ path,/);
      assert.match(src, /credentials: 'omit'/); assert.match(src, /referrerPolicy: 'no-referrer'/); assert.match(src, /redirect: 'error'/);
    } else assert.ok(!/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(src), f);
    assert.ok(!/accounts\.google\.com|gsi\/client|googleapis/.test(src), `${f}: no Google code in the game`);
    assert.ok(!/\beval\(|new Function\(|document\.write/.test(src), f);
  }
  const acct = read('js/core/account.js');
  assert.match(acct, /history\.replaceState\(null, '', location\.pathname \+ location\.search\)/, 'one-time code removed from the URL');
  assert.match(acct, /location\.assign\(`\$\{API\.base\}\/auth\/start\?cc=/, 'sign-in is a page visit to our API');
});

test('UI: every value in account templates is escaped or static', () => {
  const src = read('js/ui/account.js');
  const ok = /^(esc\(|ICON\.|liveStreak\(\)$|encodeURIComponent\(day\)$|ios \?|rows \|\||rows\}|rem\}|i \+ 1|score|total|name === me|accountName\(\) \? ` as <b>\$\{esc)/;
  const bad = [...src.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1].trim()).filter((x) => !ok.test(x) && !/^(head|line)\)$/.test(x));
  assert.deepEqual(bad.filter((x) => !/^esc\(/.test(x) && !['rows', 'rem'].includes(x)), [], 'unescaped interpolation');
  assert.ok(!/innerHTML\s*=/.test(src), 'no direct innerHTML');
  assert.match(src, /\$\('#bn', mm\.el\)\.value = /, 'name prefilled as a property, not markup');
  // board rows: name from the server is cut and escaped, numbers forced to integers
  assert.match(src, /String\(t\?\.name \?\? ''\)\.slice\(0, 16\)/); assert.match(src, /Number\(t\?\.score\) \| 0/);
});

test('notifications: asked only from a tap; push carries no data', () => {
  const src = read('js/ui/account.js');
  assert.equal((src.match(/Notification\.requestPermission\(/g) || []).length, 1);
  assert.match(src, /export async function enableReminders\(\) \{\n  if \(!pushSupported\(\)\) return false;\n  const perm = await Notification\.requestPermission\(\);/);
  const callers = [...src.matchAll(/enableReminders\(\)/g)].map((m) => src.slice(Math.max(0, m.index - 60), m.index));
  for (const c of callers.slice(1)) assert.match(c, /(yes: \(\) => \{ mm\.close\(\); |await )$|else await $/, c);
  assert.ok(!/requestPermission/.test(read('js/main.js')) && !/requestPermission/.test(read('sw.js')));
  const sw = read('sw.js');
  assert.match(sw, /addEventListener\('push'/); assert.ok(!/e\.data/.test(sw), 'push payload is never read');
  assert.match(sw, /new URL\(req\.url\)\.origin !== location\.origin\) return;/, 'API calls never go through the offline cache');
});

test('offers: optional, snoozable, never on first visit', () => {
  const src = read('js/ui/account.js');
  assert.match(src, /liveStreak\(\) >= 3/); assert.match(src, /daysPlayed\(\) >= 2/);
  assert.match(src, /7 \* DAY/); assert.match(src, /14 \* DAY/);
  assert.match(src, /data-act="no">Not now/);
  assert.match(read('js/ui/rewards.js'), /offerAfterRun\(/, 'offers come after a finished run');
  assert.ok(!/offerAfterRun|signInSheet|installSheet/.test(read('js/main.js')), 'nothing is offered at start');
});

test('copy: no claims that the game improves anything', () => {
  const claim = /\b(improv\w*|train(s|ing|ed)?\b|sharpen\w*|boost\w*|brain\w*|better (memory|focus|attention)|enhanc\w*|cognitiv\w*|smarter)\b/i;
  for (const f of ['js/ui/account.js', 'js/core/account.js', 'js/core/sync.js', 'sw.js', 'server/worker.js']) {
    const strings = [...read(f).matchAll(/(['"`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
    for (const s of strings) assert.ok(!claim.test(s), `${f}: "${s}"`);
  }
});

test('accounts off = no account UI, no network', async () => {
  const { API } = await import('../js/config.js');
  const saved = API.base; API.base = '';
  const g = globalThis;
  g.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  g.location ??= { protocol: 'https:', hostname: 'advithhruday.github.io', hash: '' };
  const { accountsOn, api } = await import('../js/core/account.js');
  assert.equal(accountsOn(), false);
  const was = g.fetch; let called = false; g.fetch = () => { called = true; };
  assert.deepEqual(await api('GET', '/me'), { status: 0, data: null });
  g.fetch = was; API.base = saved;
  assert.equal(called, false);
  API.base = 'http://insecure.example'; assert.equal(accountsOn(), false, 'never over plain http'); API.base = saved;
});
