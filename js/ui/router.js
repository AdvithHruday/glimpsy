// Route table filled in by main.js — modules call go('hq') without importing each other in a cycle.
import { clearFx } from '../core/fx.js';
export const routes = {};

// History: off Base we keep exactly one extra entry so the Android/browser Back button is handled in-game.
// Going Home calls history.back(), which lands a moment later. If the player taps into a game before it lands,
// re-arm once it does, or the phone's Back button would leave the app instead of asking "Stop playing?".
let swallowPop = false, rearm = false;
export function consumeSwallowedPop() {
  if (!swallowPop) return false;
  swallowPop = false;
  if (rearm) { rearm = false; history.pushState({ eyes: 1 }, ''); }
  return true;
}
function syncHistory(name) {
  if (swallowPop) { rearm = name !== 'hq' && name !== 'title' && name !== 'onboard'; return; }
  const armed = !!history.state?.eyes;
  if (name === 'hq') { if (armed) { swallowPop = true; history.back(); } }
  else if (name !== 'title' && name !== 'onboard' && !armed) history.pushState({ eyes: 1 }, '');
}

export function go(name, ...args) {
  document.querySelectorAll('.feedback, .modal-back').forEach((x) => x.remove());
  clearFx();
  const fn = routes[name];
  if (!fn) throw new Error('No route ' + name);
  try { syncHistory(name); } catch { /* history unavailable (file://) — harmless */ }
  return fn(...args);
}
