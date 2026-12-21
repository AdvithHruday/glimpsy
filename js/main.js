// Boot: routes, intro, deep links, service worker.
import { APP } from './config.js';
import { routes, go, consumeSwallowedPop } from './ui/router.js';
import { currentScreen } from './ui/dom.js';
import { P, update } from './core/store.js';
import { UNLOCKS, isUnlocked } from './data/missions.js';
import { unlockAudio } from './core/audio.js';
import { studioIntro, titleScreen, onboarding, hq, campaign, record, games } from './ui/hq.js';
import { playLevel, dailyIntro, quickRecon, challengeIntro, decodeChallenge } from './ui/modes.js';
import { flickerDrill, radarDrill, kimDrill } from './ui/drills.js';
import { evaluationIntro } from './ui/evaluation.js';
import { checkMedals } from './ui/rewards.js';
import { initAccounts } from './ui/account.js';

Object.assign(routes, {
  title: titleScreen,
  onboard: () => onboarding(),
  hq,
  campaign,
  record,
  games,
  mission: (i) => playLevel(i),
  daily: dailyIntro,
  evaluation: evaluationIntro,
  drill: (id) => ({ glimpse: quickRecon, flicker: flickerDrill, radar: radarDrill, kim: kimDrill }[id] || hq)(),
});

document.documentElement.classList.toggle('reduce-motion', !!P().settings.reduceMotion);
document.addEventListener('pointerdown', unlockAudio, { capture: true });
// Android back button / browser back. Off Base, router.go keeps one history entry armed, so Back is
// handled in-game: close a dialog, ask to abort a run (same path as the ✕ button, so no orphaned timers),
// or step back a screen. On Base nothing is armed, so Back leaves the app as players expect.
window.addEventListener('popstate', () => {
  if (consumeSwallowedPop()) return;
  history.pushState({ eyes: 1 }, '');
  const openModal = document.querySelector('.modal-back');
  if (openModal) { const no = openModal.querySelector('[data-act="no"]'); if (no) no.click(); else openModal.remove(); return; }
  const scr = currentScreen();
  const btn = scr && (scr.querySelector('[data-act="quit"]') || scr.querySelector('[data-act="back"]') || scr.querySelector('[data-act="home"]'));
  if (btn) btn.click();
  else if (scr && !scr.dataset.calm && !scr.classList.contains('look')) go('hq');
  // otherwise (mid-glimpse or countdown) Back is ignored — the round lasts only seconds.
});

async function boot() {
  // Clickjacking guard: GitHub Pages can't send frame-ancestors headers, so refuse to run inside another site's frame.
  if (window.top !== window.self) {
    document.getElementById('app').innerHTML = `<p style="padding:24px;font:600 18px system-ui">Open Glimpsy in its own tab: <a href="${APP.url}" target="_blank" rel="noopener">Glimpsy</a></p>`;
    return;
  }
  // v2 has no onboarding: everyone lands on Home with one big Play button.
  if (!P().onboarded) update((p) => { p.onboarded = true; });
  // Features a player already has (e.g. from v1) never get a "New!" card; only future unlocks do.
  if (!P().unlockSeen) update((p) => { p.unlockSeen = Object.fromEntries(UNLOCKS.filter((u) => isUnlocked(p, u.id)).map((u) => [u.id, true])); });
  checkMedals();
  const m = location.hash.match(/#c=([A-Za-z0-9+/_-]+)/);
  const challenge = m ? decodeChallenge(m[1]) : null;
  let seenIntro = false;
  try { seenIntro = !!sessionStorage.getItem('eyeson.intro'); sessionStorage.setItem('eyeson.intro', '1'); } catch { /* storage blocked: show the intro */ }
  // A friend's challenge opens straight away: the studio intro would only stand between them and "Sid got 7/9".
  // A broken link decodes to null and gets the normal intro, then Home.
  // Optional account: finish a Google round trip if we just came back from one, then keep progress synced.
  // Never awaited: play starts at once, whatever the network does.
  initAccounts().catch(() => {});
  if (challenge) return challengeIntro(challenge);
  if (!seenIntro) await studioIntro();
  go('hq');
}

boot().catch((e) => {
  console.error(e);
  const app = document.getElementById('app');
  app.innerHTML = '<div class="screen" style="justify-content:center;text-align:center"><h2>Something went wrong</h2><p class="mt8" id="errmsg"></p><button class="btn mt16" id="errreload">Reload</button></div>';
  app.querySelector('#errmsg').textContent = String(e?.message || e); // never parsed as HTML
  app.querySelector('#errreload').addEventListener('click', () => location.reload());
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  // A new version took over. Reload into it at a calm moment (title/Base), never mid-run.
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const calm = () => !document.querySelector('.modal-back') && !!document.querySelector('.screen[data-calm]:not(.out)');
      if (calm()) { location.reload(); return; }
      const t = setInterval(() => { if (calm()) { clearInterval(t); location.reload(); } }, 1500);
    });
  }
}
