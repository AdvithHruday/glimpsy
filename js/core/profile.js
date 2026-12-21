// The player's profile shape, plus the strict checks used whenever a profile crosses a trust boundary
// (a synced copy from the server, or a copy the server receives from a phone). Pure functions: no DOM,
// no storage, so the Cloudflare Worker imports this same file and both sides apply identical rules.

export function blank() {
  return {
    v: 1,
    created: Date.now(),
    callsign: null,
    onboarded: false,
    settings: { sound: true, haptics: true, cbSafe: false, reduceMotion: false },
    xp: 0,
    streak: { count: 0, best: 0, last: null, freezes: 1, frozenDays: [] },
    activity: {},            // dayKey -> number of completed runs
    evaluations: [],         // [{date, total, level, skills:{...}, calib}]
    evalInProgress: null,    // resume state for the monthly evaluation
    missions: {},            // missionId -> {stars, best, plays}
    daily: {},               // dayKey -> {score, grid, done}
    drills: {},              // drillId -> {best, plays, last}
    rating: { memory: 50, detail: 50, spatial: 50, change: 50, discipline: 50 }, // ratings 0..100
    medals: {},              // medalId -> timestamp
    seen: [],                // recent seeds (no-repeat guard)
    stats: { runs: 0, questions: 0, correct: 0, perfect: 0, flickerBestMs: null, spanBest: 0 },
  };
}

export const MAX_PROFILE_BYTES = 64 * 1024;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const GRID = /[\u{1F7E5}\u{1F7E9}\u2B1C\u2B1B\uFE0F]/u;

function num(v, lo, hi, d = lo) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; }
function flt(v, lo, hi) { const n = Number(v); return v == null || !Number.isFinite(n) ? null : Math.min(hi, Math.max(lo, n)); }
function numOrNull(v, lo, hi) { return v == null ? null : num(v, lo, hi, null); }
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const day = (v) => (typeof v === 'string' && DAY.test(v) ? v : null);
/** Plain object with only safe keys (never __proto__/constructor tricks), newest `cap` entries kept. */
function map(v, keyOk, fn, cap) {
  const out = {};
  if (!isObj(v)) return out;
  const keys = Object.keys(v).filter((k) => keyOk(k) && k !== '__proto__' && k !== 'constructor' && k !== 'prototype').sort().slice(-cap);
  for (const k of keys) { const r = fn(v[k]); if (r !== undefined) out[k] = r; }
  return out;
}
const cleanName = (v) => String(v ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);

/**
 * Strict copy of a profile from outside this phone. Only known fields, every value coerced to its type and range,
 * every map capped. Unknown or hostile input can never become markup, a prototype change or a huge save.
 */
export function strictProfile(raw) {
  const b = blank();
  const p = isObj(raw) ? raw : {};
  const s = isObj(p.settings) ? p.settings : {};
  const st = isObj(p.streak) ? p.streak : {};
  const stats = isObj(p.stats) ? p.stats : {};
  const rating = isObj(p.rating) ? p.rating : {};
  const out = {
    v: 1,
    created: num(p.created, 0, 4102444800000, b.created),
    callsign: p.callsign == null ? null : (cleanName(p.callsign) || null),
    onboarded: bool(p.onboarded, false),
    settings: Object.fromEntries(Object.entries(b.settings).map(([k, d]) => [k, bool(s[k], d)])),
    xp: num(p.xp, 0, 1e9, 0),
    streak: {
      count: num(st.count, 0, 100000, 0), best: num(st.best, 0, 100000, 0), last: day(st.last),
      freezes: num(st.freezes, 0, 2, 1),
      frozenDays: Array.isArray(st.frozenDays) ? st.frozenDays.map(day).filter(Boolean).slice(-60) : [],
    },
    activity: map(p.activity, (k) => DAY.test(k), (v) => num(v, 0, 10000, 0), 400),
    evaluations: (Array.isArray(p.evaluations) ? p.evaluations : []).filter(isObj).slice(-24).map((e) => ({
      date: String(day(String(e.date || '').slice(0, 10)) || ''), level: num(e.level, 1, 10, 1), total: num(e.total, 0, 100, 0),
      skills: Object.fromEntries(Object.keys(b.rating).map((k) => [k, num(e.skills?.[k], 0, 20, 0)])),
      levelName: typeof e.levelName === 'string' ? cleanName(e.levelName).slice(0, 14) : '',
      dprime: flt(e.dprime, -10, 10), practice: e.practice === true, v: num(e.v, 1, 9, 1),
      calib: isObj(e.calib) ? { sureAcc: flt(e.calib.sureAcc, 0, 1), unsureAcc: flt(e.calib.unsureAcc, 0, 1), sureN: num(e.calib.sureN, 0, 1000, 0), unsureN: num(e.calib.unsureN, 0, 1000, 0) } : null,
    })),
    evalInProgress: null, // a half-done monthly test stays on the phone that started it
    missions: map(p.missions, (k) => ID.test(k), (m) => (isObj(m) ? { stars: num(m.stars, 0, 3, 0), best: num(m.best, 0, 20, 0), plays: num(m.plays, 0, 1e6, 0) } : undefined), 500),
    daily: map(p.daily, (k) => DAY.test(k), (r) => {
      if (!isObj(r)) return undefined;
      const o = { done: bool(r.done, false), score: num(r.score, 0, 20, 0) };
      if ('total' in r) o.total = num(r.total, 1, 20, 6);
      if (typeof r.grid === 'string') o.grid = [...r.grid].filter((ch) => GRID.test(ch)).slice(0, 60).join('');
      if (r.started === true) o.started = true;
      if (r.interrupted === true) o.interrupted = true;
      return o;
    }, 400),
    drills: map(p.drills, (k) => ID.test(k), (d) => {
      if (!isObj(d)) return undefined;
      const o = { best: num(d.best, 0, 1e6, 0), plays: num(d.plays, 0, 1e6, 0) };
      if ('fastest' in d) o.fastest = numOrNull(d.fastest, 0, 600000);
      if ('last' in d) o.last = numOrNull(d.last, 0, 1e6);
      return o;
    }, 50),
    rating: Object.fromEntries(Object.keys(b.rating).map((k) => [k, num(rating[k], 0, 100, 50)])),
    medals: map(p.medals, (k) => ID.test(k), (t) => num(t, 0, 4102444800000, 0), 200),
    seen: (Array.isArray(p.seen) ? p.seen : []).filter((x) => typeof x === 'string' && x.length <= 80).slice(-200),
    stats: {
      runs: num(stats.runs, 0, 1e7, 0), questions: num(stats.questions, 0, 1e8, 0), correct: num(stats.correct, 0, 1e8, 0),
      perfect: num(stats.perfect, 0, 1e7, 0), flickerBestMs: numOrNull(stats.flickerBestMs, 0, 600000), spanBest: num(stats.spanBest, 0, 100, 0),
    },
  };
  if (isObj(p.unlockSeen)) out.unlockSeen = map(p.unlockSeen, (k) => ID.test(k), (v) => (v ? true : undefined), 50);
  return out;
}

/** Bytes of the JSON a profile turns into (what the server stores). */
export function profileBytes(p) { return new TextEncoder().encode(JSON.stringify(p)).length; }

const maxOrNull = (a, b, pick) => (a == null ? b : b == null ? a : pick(a, b));

/**
 * Combine two copies of the same player's progress (this phone + the account) without losing anything earned.
 * Both inputs go through strictProfile first. `local` wins ties for personal things (settings, name).
 */
export function mergeProfiles(localRaw, remoteRaw) {
  const a = strictProfile(localRaw), r = strictProfile(remoteRaw);
  const out = strictProfile(a);
  out.created = Math.min(a.created, r.created);
  out.callsign = a.callsign || r.callsign;
  out.onboarded = a.onboarded || r.onboarded;
  out.xp = Math.max(a.xp, r.xp);
  // Streak: whichever copy was played more recently carries the live count; best is the best of both.
  const later = !r.streak.last ? a.streak : !a.streak.last ? r.streak
    : r.streak.last > a.streak.last || (r.streak.last === a.streak.last && r.streak.count > a.streak.count) ? r.streak : a.streak;
  out.streak = { ...later, best: Math.max(a.streak.best, r.streak.best, later.count),
    frozenDays: [...new Set([...a.streak.frozenDays, ...r.streak.frozenDays])].sort().slice(-60) };
  for (const [k, v] of Object.entries(r.activity)) out.activity[k] = Math.max(out.activity[k] || 0, v);
  const evals = new Map();
  for (const e of [...r.evaluations, ...a.evaluations]) evals.set(`${e.date}|${e.total}|${e.level}`, e);
  out.evaluations = [...evals.values()].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0)).slice(-24);
  out.evalInProgress = isObj(localRaw) && isObj(localRaw.evalInProgress) ? localRaw.evalInProgress : null;
  for (const [k, m] of Object.entries(r.missions)) {
    const l = out.missions[k];
    out.missions[k] = l ? { stars: Math.max(l.stars, m.stars), best: Math.max(l.best, m.best), plays: Math.max(l.plays, m.plays) } : m;
  }
  for (const [k, d] of Object.entries(r.daily)) {
    const l = out.daily[k];
    // One Daily attempt per day: a finished one beats an unfinished one; two finished ones keep the higher score.
    if (!l || (d.done && !l.done) || (d.done && l.done && d.score > l.score)) out.daily[k] = d;
  }
  for (const [k, d] of Object.entries(r.drills)) {
    const l = out.drills[k];
    if (!l) { out.drills[k] = d; continue; }
    const m = { best: Math.max(l.best, d.best), plays: Math.max(l.plays, d.plays) };
    if ('fastest' in l || 'fastest' in d) m.fastest = maxOrNull(l.fastest, d.fastest, Math.min);
    if ('last' in l || 'last' in d) m.last = l.last ?? d.last ?? null;
    out.drills[k] = m;
  }
  out.rating = (r.stats.runs > a.stats.runs ? r : a).rating;
  for (const [k, t] of Object.entries(r.medals)) out.medals[k] = out.medals[k] ? Math.min(out.medals[k], t) : t;
  out.seen = [...new Set([...r.seen, ...a.seen])].slice(-200);
  out.stats = {
    runs: Math.max(a.stats.runs, r.stats.runs), questions: Math.max(a.stats.questions, r.stats.questions),
    correct: Math.max(a.stats.correct, r.stats.correct), perfect: Math.max(a.stats.perfect, r.stats.perfect),
    flickerBestMs: maxOrNull(a.stats.flickerBestMs, r.stats.flickerBestMs, Math.min), spanBest: Math.max(a.stats.spanBest, r.stats.spanBest),
  };
  if (a.unlockSeen || r.unlockSeen) out.unlockSeen = { ...(r.unlockSeen || {}), ...(a.unlockSeen || {}) };
  return out;
}
