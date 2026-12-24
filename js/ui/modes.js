// Levels, the Daily, Quick play and friend challenges — all the same loop: look, then tap pictures.
import { APP, TUNING } from '../config.js';
import { generateScene } from '../engine/scene.js';
import { THEME_MAP } from '../art/registry.js';
import { buildQuestions } from '../engine/questions.js';
import { recallScore } from '../engine/recall.js';
import { nudgeRating } from '../engine/scoring.js';
import { MISSIONS, WORLDS, starsFor, passMark, easedCount, levelsDone, isUnlocked, UNLOCKS } from '../data/missions.js';
import { P, update, today, daysBetween, rememberSeed } from '../core/store.js';
import { freshSeed, makeRng } from '../core/rng.js';
import { sfx } from '../core/audio.js';
import { confetti, haptic, sleep, toast, later } from '../core/fx.js';
import { mount, on, esc, $, ICON, modal } from './dom.js';
import { glimpse, askQuestions, reviewHtml } from './run.js';
import { mascot } from './mascot.js';
import { applyRun, celebrate } from './rewards.js';
import { go } from './router.js';
import { showMiss } from './miss.js';
import { prepareCard, shareCard } from './sharecard.js';
import { count, visitPost, cleanPost } from '../core/count.js';

const SCENE_THEMES = ['market', 'street', 'airbase', 'harbor', 'camp', 'safehouse'];

function xpFor(answers, recall) {
  let xp = 0, combo = 0;
  for (const a of answers) { if (a.correct) { combo++; xp += 10 + 2 * Math.min(combo, 5); } else combo = 0; }
  if (recall && !recall.skipped) xp += 5 * recall.hits.size;
  if (answers.length && answers.every((a) => a.correct)) xp += 30;
  return xp;
}
function trickStats(answers) {
  const t = answers.filter((a) => a.q.kind === 'presence' && !a.q.present);
  return { trickTotal: t.length, trickCorrect: t.filter((a) => a.correct).length };
}
/** Skill is estimated quietly from normal play (no test needed). */
function updateRatings(answers, recall) {
  const by = {};
  for (const a of answers) { (by[a.q.skill] = by[a.q.skill] || []).push(a.correct ? 1 : 0); }
  update((p) => {
    for (const [k, v] of Object.entries(by)) p.rating[k] = nudgeRating(p.rating[k], v.reduce((s, x) => s + x, 0) / v.length);
    if (recall && !recall.skipped) p.rating.memory = nudgeRating(p.rating.memory, recallScore(recall));
  });
}
const starRow = () => `<div class="stars">${[0, 1, 2].map((i) => `<span class="s" data-i="${i}">${ICON.star}</span>`).join('')}</div>`;
async function revealStars(root, n) {
  for (let i = 0; i < 3; i++) {
    await sleep(360);
    const el = root.querySelector(`.s[data-i="${i}"]`);
    if (!el) return;
    if (i < n) { el.classList.add('on'); sfx.star(i); haptic('medium'); }
  }
  if (n === 3) confetti();
}

/* ---------------- Levels ---------------- */
export async function playLevel(idx) {
  idx = Math.max(0, Math.min(MISSIONS.length - 1, Number(idx) || 0));
  const m = MISSIONS[idx];
  const prev = P().missions[m.id] || { stars: 0, best: 0, plays: 0, fails: 0 };
  const count = prev.stars ? m.count : easedCount(m, prev.fails); // silent easing after misses
  const scene = generateScene({ seed: m.seed, theme: m.theme, count, maxPerType: m.maxPerType });
  const unlockedBefore = UNLOCKS.filter((u) => isUnlocked(P(), u.id)).map((u) => u.id);
  await glimpse(scene, { ms: TUNING.glimpseMs, headline: idx === 0 && !prev.plays ? 'Look closely!' : `Level ${m.number}` });
  const qspec = { seed: `${m.seed}:a${(prev.plays || 0) + 1}:${freshSeed()}`, n: m.n, mix: m.mix, fallbacks: m.fallbacks };
  const cb = !!P().settings.cbSafe;
  const qs = buildQuestions(scene, { ...qspec, cbSafe: cb });
  const answers = await askQuestions(scene, qs, { feedback: 'instant' });
  if (!answers) return go('hq');
  const correct = answers.filter((a) => a.correct).length;
  const stars = starsFor(correct, answers.length);
  const newStars = Math.max(0, stars - (prev.stars || 0));
  update((p) => { p.missions[m.id] = { stars: Math.max(prev.stars || 0, stars), best: Math.max(prev.best || 0, correct), plays: (prev.plays || 0) + 1, fails: stars ? 0 : (prev.fails || 0) + 1 }; });
  updateRatings(answers, null);
  const res = applyRun({ xp: xpFor(answers, null) + newStars * 25, correct, total: answers.length, ...trickStats(answers) });
  const world = WORLDS[m.world];
  const worldDone = stars >= 1 && m.number % 10 === 0 && !prev.stars;
  const unlockedNow = UNLOCKS.filter((u) => isUnlocked(P(), u.id) && !unlockedBefore.includes(u.id));
  const last = idx === MISSIONS.length - 1;
  await showMiss(scene, answers); // progress is already saved above
  results({
    label: `Level ${m.number}`, correct, total: answers.length, stars, answers, res,
    worldBar: { name: world.name, color: world.color, done: levelsDoneIn(m.world), of: 10, gained: stars >= 1 && !prev.stars },
    worldDone: worldDone ? world.name : null,
    primary: stars >= 1
      ? (last ? { label: 'Home', icon: ICON.home, act: () => go('hq') } : { label: 'Next', icon: ICON.play, act: () => playLevel(idx + 1) })
      : { label: 'Try again', icon: ICON.replay, act: () => playLevel(idx) },
    replay: stars >= 1 ? () => playLevel(idx) : null,
    challenge: { seed: m.seed, theme: m.theme, count, maxPerType: m.maxPerType, label: `Level ${m.number}`, q: qspec, cb }, scene,
    unlocked: unlockedNow,
  });
}
function levelsDoneIn(w) { const p = P(); return MISSIONS.filter((m) => m.world === w && (p.missions[m.id]?.stars || 0) >= 1).length; }

/** The one results screen: lead with what went right, one big next step. */
function results(o) {
  const perfect = o.correct === o.total;
  const failed = o.stars === 0;
  const pose = failed ? 'oops' : perfect ? 'cheer' : 'wow';
  const head = o.headline || (perfect ? 'Perfect!' : failed ? 'So close!' : 'Nice one!');
  const sub = o.sub || (failed ? `${o.correct} of ${o.total}. Get ${passMark(o.total)} to win.` : `You got ${o.correct} of ${o.total}`);
  const wb = o.worldBar;
  const from = wb ? Math.round(((wb.done - (wb.gained ? 1 : 0)) / wb.of) * 100) : 0;
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="home" aria-label="${o.homeTo === 'games' ? 'Back to games' : 'Home'}">${o.homeTo === 'games' ? ICON.back : ICON.home}</button><div class="grow"></div><span class="pill blue">${esc(o.label)}</span></div>
    <div class="result-hero mt12">
      ${mascot(pose, 'lg')}
      <h1>${esc(head)}</h1>
      <p class="mt8" style="font-size:19px;font-weight:800;color:var(--text)">${esc(sub)}</p>
      ${o.stars !== undefined ? starRow() : ''}
    </div>
    ${wb ? `<div class="card row mt12" style="padding:12px 14px"><b class="display" style="color:${wb.color}">${esc(wb.name)}</b><div class="wbar"><i id="wfill" style="width:${from}%"></i></div><b class="display">${wb.done}/${wb.of}</b></div>` : ''}
    ${o.extraHtml || ''}
    <div class="spacer"></div>
    <button class="btn huge mt16" data-act="primary">${o.primary.icon || ''} ${esc(o.primary.label)}</button>
    <div class="actions-row">
      ${o.replay ? `<button class="icon-btn" data-act="replay" aria-label="Play again">${ICON.replay}</button>` : ''}
      ${o.challenge && !o.hideChallengeBtn ? `<button class="icon-btn" data-act="challenge" aria-label="Challenge a friend">${ICON.share}</button>` : ''}
    </div>
    <details class="answers"><summary>See answers</summary>${reviewHtml(o.answers)}</details>`, { cls: 'results' });
  const card = o.challenge ? prepareCard({ score: o.correct, total: o.total, label: o.challenge.label, scene: o.scene })
    : o.daily ? prepareCard({ score: o.correct, total: o.total, label: o.label, scene: o.scene, grid: o.daily.grid }) : null;
  if (card) s.dataset.card = '1';
  if (wb) later(() => { const f = $('#wfill', s); if (f) f.style.width = `${Math.round((wb.done / wb.of) * 100)}%`; }, 500);
  if (o.stars !== undefined) revealStars(s, o.stars).then(() => afterReveal(o)); else afterReveal(o);
  if (failed) sfx.wrong(); else sfx.levelup();
  on(s, {
    primary: () => o.primary.act(card),
    home: () => go(o.homeTo || 'hq'),
    replay: () => o.replay?.(),
    challenge: () => shareChallenge(o.challenge, o.correct, o.total, card),
  });
  return s;
}

function afterReveal(o) {
  if (o.worldDone) { confetti({ count: 200 }); later(() => toast(`🎉 ${esc(o.worldDone)} complete!`), 300); }
  celebrate(o.res);
  if (o.unlocked?.length) later(() => showUnlock(o.unlocked), o.worldDone ? 1200 : 500);
}

const UNLOCK_LINES = {
  daily: 'A new picture every day. Same for everyone.',
  quick: 'Endless quick rounds.',
  flicker: 'Two pictures. Spot what changes.',
  eval: 'Find your level, 1 to 10.',
  radar: 'Remember where the lights were.',
  kim: 'Something disappears. What?',
};
/** "New!" card for each newly unlocked feature. Shown on results; any the player skipped past shows on Home next time. */
export function showUnlock(list) {
  if (!list.length || document.querySelector('.modal-back') || !document.querySelector('.screen:last-of-type.results, .screen:last-of-type.home')) return; // never stack or show off-screen
  const u = list[0];
  update((p) => { (p.unlockSeen ||= {})[u.id] = true; });
  const m = modal(`<div class="unlock-card"><div class="pill gold">New!</div><div class="big-ico">${ICON[u.icon] || ICON.star}</div>
    <h2>${esc(u.name)}</h2><p style="font-size:17px">${esc(UNLOCK_LINES[u.id] || '')}</p>
    <button class="btn mt8" data-act="no">Yay!</button></div>`, { onClose: () => { if (list.length > 1) later(() => showUnlock(list.slice(1)), 250); } });
  sfx.levelup(); haptic('success');
  on(m.el, { no: () => m.close() });
}

/* ---------------- Daily ---------------- */
export function dailyNumber(day = today()) { return daysBetween(TUNING.dailyEpoch, day) + 1; }
export function dailySpec(day = today()) {
  const n = dailyNumber(day);
  return { n, seed: `daily-${day}-v2`, theme: SCENE_THEMES[((n % 6) + 6) % 6], count: 8, maxPerType: 2, q: 6 };
}

export function dailyIntro() {
  const d = dailySpec();
  let rec = P().daily[today()];
  if (rec?.started && !rec.done) {
    // the picture was already shown once — an interrupted attempt cannot be replayed (fair for everyone)
    rec = { done: true, score: 0, total: d.q, grid: '⬜'.repeat(d.q), interrupted: true };
    update((p) => { p.daily[today()] = rec; });
  }
  if (rec?.done) return dailyResult(rec, d);
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
    <div class="spacer"></div>
    <div class="game-intro"><div class="demo">${ICON.sun}</div><h1>Daily #${d.n}</h1>
      <p style="font-size:18px">Same picture for everyone.<br>One try.</p></div>
    <div class="spacer"></div>
    <button class="btn huge" data-act="go">${ICON.play} Play</button>`);
  on(s, { back: () => go('hq'), go: () => playDaily() });
}

async function playDaily() {
  const d = dailySpec();
  const day = today();
  update((p) => { p.daily[day] = { done: false, started: true }; }); // lock the attempt: quitting can't re-roll
  const scene = generateScene({ seed: d.seed, theme: d.theme, count: d.count, maxPerType: d.maxPerType });
  await glimpse(scene, { ms: TUNING.glimpseMs, headline: `Daily #${d.n}` });
  const qs = buildQuestions(scene, { n: d.q, seed: d.seed + ':q', cbSafe: P().settings.cbSafe,
    mix: { spot: 1, color: 2, count: 1, presence: 1, locate: 1 }, fallbacks: ['presence', 'color', 'spot', 'locate'] });
  const given = [];
  let answers = await askQuestions(scene, qs, { feedback: 'instant', onAnswer: (a) => given.push(a) });
  if (!answers) answers = qs.map((q, k) => given[k] || { q, value: null, correct: false }); // unanswered = miss
  const correct = answers.filter((a) => a.correct).length;
  const grid = answers.map((a) => (a.correct ? '🟩' : '⬜')).join('');
  const rec = { done: true, score: correct, total: answers.length, grid };
  update((p) => { p.daily[day] = rec; });
  updateRatings(answers, null);
  const res = applyRun({ xp: xpFor(answers, null) + 40, correct, total: answers.length, ...trickStats(answers) });
  await showMiss(scene, answers); // the Daily result is already saved above
  results({
    label: `Daily #${d.n}`, correct, total: answers.length, answers, res, scene, daily: rec,
    headline: correct === answers.length ? 'Perfect!' : correct >= answers.length / 2 ? 'Nice one!' : 'Good try!',
    primary: { label: 'Share', icon: ICON.share, act: (card) => shareDaily(rec, d, card) },
    extraHtml: `<div class="card mt12 center"><div class="emojigrid">${grid}</div><p class="note">Next picture in <b>${untilMidnight()}</b></p></div>`,
  });
  if (correct === answers.length) confetti();
}

function untilMidnight() {
  const n = new Date(); const m = new Date(n); m.setHours(24, 0, 0, 0);
  const mins = Math.floor((m - n) / 60000);
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function dailyResult(rec, d) {
  const total = rec.total || 10;
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
    <div class="result-hero mt24">${mascot('wave', 'lg')}<h1>Daily #${d.n}</h1>
      <div class="big-score mt8">${rec.score}<small>/${total}</small></div>
      <div class="emojigrid mt8">${esc(rec.grid)}</div></div>
    <div class="card mt16 center"><p>Next picture in</p><div class="display" style="font-size:34px">${untilMidnight()}</div></div>
    <div class="spacer"></div>
    <button class="btn huge" data-act="share">${ICON.share} Share</button>`);
  const scene = generateScene({ seed: d.seed, theme: d.theme, count: d.count, maxPerType: d.maxPerType });
  const card = prepareCard({ score: rec.score, total, label: `Daily #${d.n}`, scene, grid: rec.grid });
  on(s, { back: () => go('hq'), share: () => shareDaily(rec, d, card) });
}

async function shareDaily(rec, d, card) {
  const streak = P().streak.count;
  const text = `${APP.name} · Daily #${d.n}\n👁️ ${rec.score}/${rec.total || 10}\n${rec.grid}${streak > 1 ? `\n🔥 ${streak} days` : ''}\n${APP.url}?p=${visitPost() || 'daily'}.fr`;
  count('share');
  if (card && await shareCard(card, text)) return;
  shareText(text, 'Copied! Paste it anywhere.');
}

/* ---------------- Friend challenge ---------------- */
const FUN_NAMES = ['Sunny Owl', 'Quick Fox', 'Happy Hawk', 'Lucky Panda', 'Sharp Koala', 'Swift Otter', 'Bright Lynx', 'Jolly Robin', 'Clever Crow', 'Brave Bee', 'Cosmic Cat', 'Zippy Tiger'];
export function funName() { return FUN_NAMES[Math.floor(Math.random() * FUN_NAMES.length)]; }
export const cleanName = (v) => String(v || '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);

/** The question makers a link may name. Anything else (e.g. "constructor") is dropped. */
const Q_KINDS = ['color', 'count', 'number', 'presence', 'yes', 'no', 'which', 'spot', 'locate', 'leftOf'];
// Links made before v3 carry no questions: they get fresh ones with this mix, as before.
const OLD_LINK_MIX = { spot: 2, color: 2, count: 1, presence: 2, locate: 1, which: 1 };
const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };

function encodeChallenge(c, score, total) {
  const obj = { s: c.seed, t: c.theme, c: c.count, m: c.maxPerType, sc: score, of: total, n: P().callsign || 'A friend', l: c.label, v: 3 };
  if (visitPost()) obj.f = visitPost(); // the post this chain started from: a post's code, never a person's
  if (c.q) { // the exact questions the sender answered: seed, how many, which kinds in which order, fallbacks
    obj.q = c.q.seed; obj.qn = c.q.n;
    if (c.q.mix) obj.qm = Object.entries(c.q.mix);
    if (c.q.fallbacks) obj.qf = c.q.fallbacks;
    if (c.cb) obj.b = 1;
  }
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/=+$/, '');
}
export function decodeChallenge(str) {
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(str))));
    if (!o || typeof o !== 'object' || !o.s || !o.t || !Object.prototype.hasOwnProperty.call(THEME_MAP, String(o.t)) || String(o.t) === 'kim') return null; // only real scene themes
    const total = Math.max(1, Math.min(10, Math.round(Number(o.of)) || 6));
    return { seed: String(o.s).slice(0, 80), theme: String(o.t), count: Math.max(3, Math.min(14, Math.round(Number(o.c)) || 8)),
      maxPerType: Math.max(1, Math.min(2, Math.round(Number(o.m)) || 1)), score: Math.max(0, Math.min(total, Math.round(Number(o.sc)) || 0)), total,
      from: cleanName(o.n) || 'A friend', label: String(o.l || 'Challenge').slice(0, 40), q: decodeQ(o, total), cb: o.b === 1, via: cleanPost(o.f) };
  } catch { return null; }
}
/** The question recipe from a link, cleaned: unknown kinds dropped, numbers clamped, sizes capped. null = none. */
function decodeQ(o, total) {
  if (typeof o.q !== 'string' || !o.q.trim()) return null;
  const q = { seed: o.q.slice(0, 120), n: int(o.qn, 1, 10, total) };
  if (Array.isArray(o.qm)) {
    const mix = {};
    for (const pair of o.qm.slice(0, 12)) {
      if (!Array.isArray(pair) || !Q_KINDS.includes(String(pair[0])) || Object.prototype.hasOwnProperty.call(mix, String(pair[0]))) continue;
      mix[String(pair[0])] = int(pair[1], 0, 10, 0);
    }
    if (Object.keys(mix).length) q.mix = mix;
  }
  if (Array.isArray(o.qf)) {
    const f = o.qf.slice(0, 16).map(String).filter((k) => Q_KINDS.includes(k));
    if (f.length) q.fallbacks = f;
  }
  return q;
}
/** Ask for a name only when it is first needed: the first time a player sends a challenge. */
function withName(then) {
  if (P().callsign) return then();
  const def = funName();
  const m = modal(`<div class="center">${mascot('wave')}</div><h2 class="center mt8">Your name?</h2>
    <input class="text-input mt16" id="nm" maxlength="14" value="${esc(def)}" autocomplete="off" spellcheck="false">
    <button class="btn mt16" data-act="ok">${ICON.check} OK</button>`);
  m.el.querySelector('.mascot').style.margin = '0 auto';
  on(m.el, { ok: () => { const v = cleanName($('#nm', m.el).value) || def; update((p) => { p.callsign = v; }); m.close(); then(); } });
}
function shareChallenge(c, score, total, card) {
  withName(async () => {
    const url = `${APP.url}#c=${encodeChallenge(c, score, total)}`;
    const text = `I got ${score}/${total} on ${c.label} in ${APP.name}. You get 10 seconds. Can you beat me?\n${url}`;
    count('share');
    if (card && await shareCard(card, text)) return;
    shareText(text, 'Link copied! Send it to a friend.');
  });
}

export function challengeIntro(ch) {
  const s = mount(`
    <div class="spacer"></div>
    <div class="result-hero">${mascot('wave', 'lg')}
      <h1 class="mt8">${esc(ch.from)} got ${ch.score}/${ch.total}</h1>
      <p class="mt8" style="font-size:19px;font-weight:800;color:var(--text)">Can you beat that?</p></div>
    <div class="spacer"></div>
    <button class="btn huge" data-act="go">${ICON.play} Play</button>
    <button class="link mt8" data-act="back">Not now</button>`, { cls: 'challenge' });
  on(s, {
    back: () => { history.replaceState(null, '', location.pathname); go('hq'); },
    go: async () => {
      history.replaceState(null, '', location.pathname);
      const scene = generateScene({ seed: ch.seed, theme: ch.theme, count: ch.count, maxPerType: ch.maxPerType });
      await glimpse(scene, { ms: TUNING.glimpseMs, headline: 'Look closely!' });
      // Same questions as the sender. Colour-blind mode on either side keeps the questions; it only swaps wrong colours.
      const qspec = ch.q || { seed: ch.seed + ':ch:' + freshSeed(), n: ch.total, mix: OLD_LINK_MIX };
      const cb = ch.cb || !!P().settings.cbSafe;
      const qs = buildQuestions(scene, { ...qspec, cbSafe: cb });
      const answers = await askQuestions(scene, qs, { feedback: 'instant' });
      if (!answers) return go('hq');
      const correct = answers.filter((a) => a.correct).length;
      updateRatings(answers, null);
      const res = applyRun({ xp: xpFor(answers, null), correct, total: answers.length, ...trickStats(answers) });
      const won = correct > ch.score;
      await showMiss(scene, answers);
      const back = { ...ch, q: qspec, cb }; // "Send it back": same picture, same questions
      results({ label: 'Challenge', correct, total: answers.length, answers, res, scene, challenge: back, hideChallengeBtn: true,
        headline: won ? 'You won!' : correct === ch.score ? 'It\'s a tie!' : `${ch.from} wins`,
        sub: `You ${correct} · ${ch.from} ${ch.score}`,
        primary: { label: 'Send it back', icon: ICON.share, act: (card) => shareChallenge(back, correct, answers.length, card) },
        replay: null });
      if (won) confetti();
    },
  });
}

/* ---------------- Quick play (endless, adaptive) ---------------- */
export async function quickRecon() {
  const p = P();
  const level = (p.rating.detail + p.rating.spatial + p.rating.discipline) / 3;
  const count = Math.round(4 + (level / 100) * 8);
  const seed = 'qr-' + freshSeed();
  const theme = makeRng(seed).pick(SCENE_THEMES);
  rememberSeed(seed);
  const mpt = level > 45 ? 2 : 1;
  const scene = generateScene({ seed, theme, count, maxPerType: mpt });
  await glimpse(scene, { ms: TUNING.glimpseMs, headline: 'Quick play' });
  const qspec = { seed: seed + ':q', n: 6 };
  const cb = !!p.settings.cbSafe;
  const qs = buildQuestions(scene, { ...qspec, cbSafe: cb });
  const answers = await askQuestions(scene, qs, { feedback: 'instant' });
  if (!answers) return go('games');
  const correct = answers.filter((a) => a.correct).length;
  updateRatings(answers, null);
  update((pp) => { const d = pp.drills.glimpse || (pp.drills.glimpse = { best: 0, plays: 0 }); d.plays++; d.best = Math.max(d.best, correct); });
  const res = applyRun({ xp: xpFor(answers, null), correct, total: answers.length, ...trickStats(answers) });
  await showMiss(scene, answers);
  results({ label: 'Quick play', scene, homeTo: 'games', correct, total: answers.length, answers, res,
    headline: correct === answers.length ? 'Perfect!' : correct >= 3 ? 'Nice one!' : 'Good try!',
    primary: { label: 'Again', icon: ICON.replay, act: () => quickRecon() },
    challenge: { seed, theme, count, maxPerType: mpt, label: 'Quick play', q: qspec, cb } });
}

/* ---------------- sharing ---------------- */
export async function shareText(text, copiedMsg) {
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast(copiedMsg); }
  catch {
    const m = modal(`<h3>Copy this</h3><textarea class="recall-box mt12" readonly>${esc(text)}</textarea><button class="btn mt16" data-act="x">Done</button>`);
    on(m.el, { x: () => m.close() });
  }
}

export { levelsDone };
