// Progress bookkeeping after every run, and the few celebrations worth interrupting for.
import { P, update, markActive } from '../core/store.js';
import { MEDALS, rankFor } from '../data/progression.js';
import * as M from '../data/missions.js';
import { sfx } from '../core/audio.js';
import { toast, haptic, later } from '../core/fx.js';
import { esc } from './dom.js';
import { offerAfterRun } from './account.js';

/**
 * Apply the result of any run. ctx: { xp, correct, total, recallHits, recallIntrusions, trickTotal, trickCorrect }
 * Returns { xpGained, rankBefore, rankAfter, rankUp, streakEvents, newMedals }
 */
export function applyRun(ctx) {
  const before = rankFor(P().xp);
  const streakEvents = markActive();
  update((p) => {
    p.xp += Math.max(0, Math.round(ctx.xp || 0));
    p.stats.runs++;
    p.stats.questions += ctx.total || 0;
    p.stats.correct += ctx.correct || 0;
    if (ctx.total && ctx.correct === ctx.total) p.stats.perfect++;
  });
  const after = rankFor(P().xp);
  const newMedals = checkMedals(ctx);
  return { xpGained: Math.round(ctx.xp || 0), rankBefore: before, rankAfter: after, rankUp: after.index > before.index, streakEvents, newMedals };
}

export function checkMedals(ctx = null) {
  const p = P();
  const got = [];
  for (const m of MEDALS) {
    if (p.medals[m.id]) continue;
    let ok = false;
    try { ok = m.test(p, ctx, M); } catch { ok = false; }
    if (ok) got.push(m);
  }
  if (got.length) update((pp) => { for (const m of got) pp.medals[m.id] = Date.now(); });
  return got;
}

/** Streak and badge toasts, only once the player has met those systems (no early noise). */
export function celebrate(res) {
  const p = P();
  let delay = 900;
  if (M.isUnlocked(p, 'daily') && (res.streakEvents.includes('extended') || res.streakEvents.includes('started'))) {
    later(() => toast(`🔥 ${p.streak.count}-day streak`), delay); delay += 1100;
  }
  if (res.streakEvents.includes('frozen')) { later(() => toast('🧊 A freeze saved your streak'), delay); delay += 1100; }
  if (res.streakEvents.includes('freeze-earned')) { later(() => toast('🧊 +1 streak freeze'), delay); delay += 1100; }
  if (M.levelsDone(p) >= 10) {
    for (const m of res.newMedals.slice(0, 2)) {
      later(() => { sfx.star(2); haptic('success'); toast(`<div class="medal-pop"><span class="mi">${m.icon}</span><div>New badge<br><b>${esc(m.name)}</b></div></div>`, { ms: 2800 }); }, delay);
      delay += 1400;
    }
  }
  offerAfterRun(delay + 1200); // at most one calm offer (sign-in / install) per visit, only once earned
}

/** Kept so older call sites compile; XP is no longer shown. */
export function xpBlock() { return ''; }
