// The level path: 5 worlds × 10 levels. Each level is a fixed seed, so its scene and answer key are
// identical for every player; question order and option order are reshuffled every play.
// Difficulty is a sawtooth (King-style): it climbs inside a block of 5 and each block ends on a slightly
// harder level, then eases. World 1 is built to be nearly impossible to fail.

export const WORLDS = [
  { id: 0, theme: 'market',    name: 'Market',   color: '#ff8a3d', soft: '#fff1e6' },
  { id: 1, theme: 'airbase',   name: 'Airport',  color: '#3b82f6', soft: '#e8f1ff' },
  { id: 2, theme: 'harbor',    name: 'Harbour',  color: '#14b8a6', soft: '#e3fbf7' },
  { id: 3, theme: 'camp',      name: 'Campsite', color: '#84cc16', soft: '#f1fbe2' },
  { id: 4, theme: 'safehouse', name: 'Desk',     color: '#a855f7', soft: '#f6edff' },
];
export const THEATERS = WORLDS; // legacy name used by older modules

/** Question kinds unlock along the path, one new kind every two levels in World 1. */
function mixFor(i, n) {
  const w = Math.floor(i / 10), k = i % 10;
  if (w === 0) {
    if (k < 2) return { mix: { spot: n }, fallbacks: ['spot', 'presence'] };
    if (k < 4) return { mix: { spot: n - 1, color: 1 }, fallbacks: ['spot', 'color', 'presence'] };
    if (k < 6) return { mix: { spot: 2, color: 1, count: 1, presence: n - 4 }, fallbacks: ['spot', 'presence', 'color'] };
    if (k < 8) return { mix: { spot: 1, color: 1, count: 1, presence: 2 }, fallbacks: ['presence', 'spot', 'color'] };
    return { mix: { spot: 1, color: 1, count: 1, presence: 1, locate: 1 }, fallbacks: ['presence', 'spot', 'color', 'locate'] };
  }
  if (w === 1) return { mix: { spot: 1, color: 1, count: 1, presence: 1, locate: 1, which: 1 }, fallbacks: ['presence', 'color', 'spot', 'locate'] };
  return { mix: { color: 2, count: 1, presence: 1, locate: 1, which: 1, leftOf: w >= 3 ? 1 : 0, number: 1 }, fallbacks: ['presence', 'color', 'locate', 'spot', 'count'] };
}

function params(i) {
  const w = Math.floor(i / 10), k = i % 10;
  const hard = k % 5 === 4;                       // levels 5, 10, 15 … are the short "hard" peaks
  const base = [3, 5, 6, 7, 8][w];
  const count = Math.min(14, base + Math.floor(k / 2) + (hard ? 1 : 0));
  const n = w === 0 ? (k < 2 ? 3 : k < 4 ? 4 : 5) : w < 3 ? 6 : 7;
  return { count, maxPerType: w === 0 ? (k >= 5 ? 2 : 1) : 2, n, hard, ...mixFor(i, n) };
}

export const MISSIONS = Array.from({ length: 50 }, (_, i) => {
  const world = WORLDS[Math.floor(i / 10)];
  return {
    id: `m${String(i + 1).padStart(2, '0')}`,   // kept from v1 so earned stars carry over
    index: i,
    number: i + 1,
    world: world.id,
    theater: world.id,
    theme: world.theme,
    seed: `level-${i + 1}-v2`,
    ...params(i),
  };
});
export const LEVELS_PATH = MISSIONS;

export function missionUnlocked(p, i) {
  if (i === 0) return true;
  const prev = MISSIONS[i - 1];
  return (p.missions[prev.id]?.stars || 0) >= 1;
}
export function theaterCleared(p, t) {
  return MISSIONS.filter((m) => m.world === t).every((m) => (p.missions[m.id]?.stars || 0) >= 1);
}
export function totalStars(p) {
  return MISSIONS.reduce((s, m) => s + (p.missions[m.id]?.stars || 0), 0);
}
export function levelsDone(p) {
  return MISSIONS.filter((m) => (p.missions[m.id]?.stars || 0) >= 1).length;
}
/** The next level to play: first unlocked level without a star (or the last one). */
export function nextLevelIndex(p) {
  const i = MISSIONS.findIndex((m, k) => missionUnlocked(p, k) && !(p.missions[m.id]?.stars));
  return i === -1 ? MISSIONS.length - 1 : i;
}
/** Stars from correct answers. All right = 3, one slip = 2, about half = 1. */
export function starsFor(correct, total) {
  if (correct >= total) return 3;
  if (correct >= total - 1 && total >= 3) return 2;
  const one = total <= 3 ? 1 : Math.ceil(total / 2);
  return correct >= one ? 1 : 0;
}
export function passMark(total) { return total <= 3 ? 1 : Math.ceil(total / 2); }

/** Silent easing: after repeated misses on a level, the next try shows a slightly smaller scene. */
export function easedCount(m, fails) {
  return Math.max(3, m.count - Math.min(2, fails || 0));
}

/* ---------------- feature unlocks (derived from progress, so old profiles keep what they earned) ---------------- */
export const UNLOCKS = [
  { id: 'daily',   at: 3,  name: 'Daily',      icon: 'sun' },
  { id: 'quick',   at: 10, name: 'Quick play', icon: 'bolt' },
  { id: 'flicker', at: 10, name: 'Flicker',    icon: 'flicker' },
  { id: 'eval',    at: 10, name: 'Eye Test',   icon: 'eye' },
  { id: 'radar',   at: 15, name: 'Radar',      icon: 'radar' },
  { id: 'kim',     at: 20, name: 'What\'s gone?', icon: 'kim' },
];
export function isUnlocked(p, id) {
  const u = UNLOCKS.find((x) => x.id === id);
  if (!u) return true;
  if (levelsDone(p) >= u.at) return true;
  // anything the player already used in v1 stays open
  if (id === 'daily') return Object.keys(p.daily || {}).length > 0;
  if (id === 'eval') return (p.evaluations || []).length > 0 || !!p.evalInProgress;
  if (id === 'quick') return !!p.drills?.glimpse;
  return !!p.drills?.[id];
}
