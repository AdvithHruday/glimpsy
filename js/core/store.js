// Local-first persistence. One versioned profile object in localStorage, saved after every change.
const KEY = 'eyeson.profile.v1';

const today = () => dayKey(new Date());
export function dayKey(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function daysBetween(a, b) { // day keys
  const pa = new Date(a + 'T12:00:00'), pb = new Date(b + 'T12:00:00');
  return Math.round((pb - pa) / 86400000);
}

function blank() {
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
    rating: { memory: 50, detail: 50, spatial: 50, change: 50, discipline: 50 }, // training ratings 0..100
    medals: {},              // medalId -> timestamp
    seen: [],                // recent seeds (no-repeat guard)
    stats: { runs: 0, questions: 0, correct: 0, perfect: 0, flickerBestMs: null, spanBest: 0 },
  };
}

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank();
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return blank();
    const b = blank();
    return clean({ ...b, ...p, settings: { ...b.settings, ...p.settings }, streak: { ...b.streak, ...p.streak },
      rating: { ...b.rating, ...p.rating }, stats: { ...b.stats, ...p.stats } }, b);
  } catch { return blank(); }
}

/** A saved profile is data, never markup: coerce the values the UI prints so a corrupted or edited save can't inject HTML. */
// (function declarations, not consts: load() runs at module start, before any const below exists)
function num(v, lo, hi, d = lo) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; }
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function clean(p, b) {
  for (const k of ['missions', 'daily', 'drills', 'medals', 'activity']) p[k] = obj(p[k]);
  p.seen = Array.isArray(p.seen) ? p.seen.slice(-200) : [];
  p.evaluations = Array.isArray(p.evaluations) ? p.evaluations.filter((e) => e && typeof e === 'object').map((e) => ({
    ...e, level: num(e.level, 1, 10, 1), total: num(e.total, 0, 100, 0), date: String(e.date || '').slice(0, 10),
    skills: Object.fromEntries(Object.keys(p.rating).map((k) => [k, num(e.skills?.[k], 0, 20, 0)])),
  })) : [];
  for (const [d, r] of Object.entries(p.daily)) {
    if (!r || typeof r !== 'object') { delete p.daily[d]; continue; }
    r.score = num(r.score, 0, 20, 0); if ('total' in r) r.total = num(r.total, 1, 20, 6);
    if (typeof r.grid === 'string') r.grid = [...r.grid].filter((ch) => /[\u{1F7E5}\u{1F7E9}\u2B1C\u2B1B\uFE0F]/u.test(ch)).slice(0, 60).join('');
  }
  for (const m of Object.values(p.missions)) if (m && typeof m === 'object') { m.stars = num(m.stars, 0, 3, 0); m.best = num(m.best, 0, 20, 0); }
  for (const k of Object.keys(p.rating)) p.rating[k] = num(p.rating[k], 0, 100, 50);
  p.xp = num(p.xp, 0, 1e9, 0);
  p.callsign = p.callsign == null ? null : String(p.callsign).slice(0, 14);
  return p;
}

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or blocked — game keeps running */ }
}
export const P = () => state;
export function update(fn) { fn(state); save(); return state; }
export function resetAll() { state = blank(); save(); }

/** Record a completed run today: activity + streak (with automatic freeze use). Returns streak events. */
export function markActive() {
  const t = today();
  const s = state.streak;
  const events = [];
  state.activity[t] = (state.activity[t] || 0) + 1;
  if (s.last === t) { save(); return events; }
  if (!s.last) { s.count = 1; events.push('started'); }
  else {
    const gap = daysBetween(s.last, t);
    if (gap === 1) { s.count++; events.push('extended'); }
    else if (gap > 1) {
      const missed = gap - 1;
      if (missed <= s.freezes) {
        s.freezes -= missed;
        for (let i = 1; i <= missed; i++) {
          const d = new Date(s.last + 'T12:00:00'); d.setDate(d.getDate() + i); s.frozenDays.push(dayKey(d));
        }
        s.count++; events.push('frozen');
      } else { s.count = 1; events.push('reset'); }
    }
  }
  s.last = t;
  s.best = Math.max(s.best, s.count);
  // earn a freeze every 7 days of streak, hold max 2 (Duolingo-style safety net, free — never sold)
  if (s.count > 0 && s.count % 7 === 0 && s.freezes < 2) { s.freezes++; events.push('freeze-earned'); }
  save();
  return events;
}

/** Streak as the player should see it right now (0 if it already lapsed beyond freezes). */
export function liveStreak() {
  const s = state.streak;
  if (!s.last) return 0;
  const gap = daysBetween(s.last, today());
  if (gap <= 1) return s.count;
  return gap - 1 <= s.freezes ? s.count : 0;
}
export function playedToday() { return !!state.activity[today()]; }
export { today };

/** Remember a seed so generated content does not repeat soon. */
export function rememberSeed(seed) {
  state.seen.push(seed);
  if (state.seen.length > 400) state.seen.splice(0, state.seen.length - 400);
}
