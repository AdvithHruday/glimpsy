// Studio intro, Home (one big Play button over the level path), World map and Me (profile + settings).
import { APP } from '../config.js';
import { P, update, liveStreak, playedToday, today, resetAll } from '../core/store.js';
import { MEDALS, titleFor } from '../data/progression.js';
import { MISSIONS, WORLDS, missionUnlocked, totalStars, levelsDone, nextLevelIndex, isUnlocked, UNLOCKS } from '../data/missions.js';
import { SKILLS } from '../engine/questions.js';
import { generateScene, renderScene, objectSVG, themeVocabulary } from '../engine/scene.js';
import { makeRng } from '../core/rng.js';
import { unlockAudio, sfx } from '../core/audio.js';
import { toast, reduceMotion, later } from '../core/fx.js';
import { mount, on, esc, $, ICON, el, modal } from './dom.js';
import { mascot } from './mascot.js';
import { dailySpec, cleanName, funName, showUnlock } from './modes.js';
import { lastEval, evalDaysLeft, SKILL_COLORS, showReport, levelName } from './evaluation.js';
import { go } from './router.js';
import { COUNT } from '../config.js';
import { countOff, setCountOff } from '../core/count.js';

/* ---------------- Studio intro (short, skippable from the first frame) ---------------- */
export async function studioIntro() {
  // Make sure the logo is decoded before the timeline starts (slow networks), but never wait > 2.5s.
  const img = new Image(); img.src = 'assets/brand/topgun-intro.png';
  await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
  return new Promise((resolve) => {
    const intro = el(`<div class="intro" role="img" aria-label="${esc(APP.studio)}">
      <div class="glow"></div><div class="grain"></div>
      <div class="logo-wrap"><div class="streak-line"></div><img class="logo" src="assets/brand/topgun-intro.png" alt="TOP GUN"><div class="prod">PRODUCTIONS</div></div>
      <div class="presents">PRESENTS</div>
      <button class="skip">SKIP ›</button></div>`);
    document.body.appendChild(intro);
    document.querySelector('.boot')?.remove();
    let done = false;
    const end = () => {
      if (done) return; done = true;
      intro.classList.add('out');
      setTimeout(() => { intro.remove(); resolve(); }, 450);
    };
    intro.addEventListener('pointerdown', () => { unlockAudio(); end(); });
    setTimeout(end, reduceMotion() ? 1000 : 2500);
  });
}

/* ---------------- helpers ---------------- */
const thumbCache = {};
function worldThumb(theme) {
  if (!thumbCache[theme]) thumbCache[theme] = renderScene(generateScene({ seed: 'thumb-' + theme, theme, count: 3, maxPerType: 1 }), { backdropOnly: true });
  return thumbCache[theme];
}
/** A few pictures from the world, so players see what the game looks like before they press Play. */
function peekIcons(world, k = 4) {
  const rng = makeRng('peek:' + world.theme + ':' + today());
  return rng.sample(themeVocabulary(world.theme).filter((o) => !['man', 'woman'].includes(o.id)), k)
    .map((o) => `<span class="pk">${objectSVG(o.id, o.colorable ? rng.pick(o.colors) : undefined)}</span>`).join('');
}
function extraBtn(id, label, icon, badge = '') {
  return `<button class="extra" data-act="x" data-x="${id}"><span class="ico">${icon}</span>${badge}<span>${esc(label)}</span></button>`;
}

/* ---------------- Home ---------------- */
export function hq() {
  const p = P();
  const ni = nextLevelIndex(p);
  const m = MISSIONS[ni];
  const world = WORLDS[m.world];
  const doneHere = MISSIONS.filter((x) => x.world === m.world && (p.missions[x.id]?.stars || 0) >= 1).length;
  const allDone = levelsDone(p) === MISSIONS.length;
  const first = !p.stats.runs;
  const showStreak = liveStreak() > 0 || Object.keys(p.daily).length > 0;
  // path: two behind, current, two ahead
  const lo = Math.max(0, Math.min(ni - 2, MISSIONS.length - 5));
  const nodes = MISSIONS.slice(lo, lo + 5).map((x) => {
    const st = p.missions[x.id]?.stars || 0;
    const cls = x.index === ni && !allDone ? 'cur' : st ? 'done' : missionUnlocked(p, x.index) ? '' : 'locked';
    return `<button class="node ${cls}" data-act="lvl" data-i="${x.index}" aria-label="Level ${x.number}">${cls === 'locked' ? ICON.lock : x.number}</button>`;
  }).join('');
  // extras: what is unlocked, plus one teaser for the next unlock (a near goal)
  const d = p.daily[today()];
  const ex = [];
  if (isUnlocked(p, 'daily')) ex.push(extraBtn('daily', `Daily`, ICON.sun, d?.done ? `<span class="dot done">✓</span>` : '<span class="dot">1</span>'));
  ex.push(extraBtn('games', 'Games', ICON.games, p.evalInProgress ? '<span class="dot">!</span>' : ''));
  const teaser = UNLOCKS.find((u) => !isUnlocked(p, u.id));
  const TICON = { daily: ICON.sun, quick: ICON.bolt, flicker: ICON.flicker, eval: ICON.eye, radar: ICON.radar, kim: ICON.kim };
  if (teaser) ex.push(`<button class="extra soon" data-act="soon" aria-label="${esc(teaser.name)} unlocks at level ${teaser.at}"><span class="ico">${TICON[teaser.id] || ICON.lock}</span><span class="dot lock">${ICON.lock}</span><span>${esc(teaser.name)} · Lv ${teaser.at}</span></button>`);

  const s = mount(`
    <div class="topbar">
      <button class="me-btn" data-act="me" aria-label="Me"><img src="assets/brand/icon-192.png" alt=""></button>
      <div class="grow"></div>
      ${showStreak ? `<div class="streak ${playedToday() ? '' : 'cold'}" aria-label="Day streak">${ICON.flame}${liveStreak()}</div>` : ''}
      <span class="pill gold" aria-label="Stars">${ICON.star}${totalStars(p)}</span>
    </div>
    <button class="world-card" data-act="map" aria-label="World map">
      <div class="pic">${worldThumb(world.theme)}<span class="pill tag">World ${world.id + 1}</span></div>
      <div class="info"><h2>${esc(world.name)}</h2><div class="wbar"><i style="width:${doneHere * 10}%"></i></div><b>${doneHere}/10</b></div>
    </button>
    <div class="path">${nodes}</div>
    <div class="spacer"></div>
    <div class="hello">${mascot(first ? 'wave' : 'idle', 'sm')}<div class="bubble">${first ? 'Look, then remember!' : allDone ? 'You did it all!' : 'Ready?'}</div></div>
    <div class="peek" aria-hidden="true">${peekIcons(world)}</div>
    <div class="spacer"></div>
    <button class="btn huge" data-act="play">${ICON.play} ${allDone ? 'Play again' : `Level ${m.number}`}</button>
    ${ex.length ? `<div class="extras">${ex.join('')}</div>` : ''}`, { cls: 'home' });
  s.dataset.calm = '1'; // the service worker may reload into a new version on this screen
  const unseen = UNLOCKS.filter((u) => isUnlocked(p, u.id) && !p.unlockSeen?.[u.id]);
  if (unseen.length) later(() => showUnlock(unseen), 600); // unlock cards the player tapped past
  on(s, {
    play: () => { unlockAudio(); go('mission', ni); },
    lvl: (b) => {
      const i = Number(b.dataset.i);
      if (!missionUnlocked(P(), i)) { toast('Win the level before it first'); return; }
      go('mission', i);
    },
    map: () => go('campaign'),
    me: () => go('record'),
    soon: () => { if (teaser) toast(`Win level ${teaser.at} to open the ${esc(teaser.name)}!`); },
    x: (b) => {
      const k = b.dataset.x;
      if (k === 'daily') go('daily');
      else if (k === 'games') go('games');
      else if (k === 'eval') go('evaluation');
      else if (k === 'quick') go('drill', 'glimpse');
      else go('drill', k);
    },
  });
}
export function bindNav() { /* no tab bar in v2 */ }

/* ---------------- Games: every mini-game, open from the start ---------------- */
export const GAMES = [
  { id: 'quick',   name: 'Quick play',   icon: 'bolt',    line: 'Look, then answer.',        best: (p) => p.drills.glimpse?.best },
  { id: 'flicker', name: 'Flicker',      icon: 'flicker', line: 'Spot what changes.',        best: (p) => p.drills.flicker?.best },
  { id: 'radar',   name: 'Radar',        icon: 'radar',   line: 'Remember the lights.',      best: (p) => p.drills.radar?.best },
  { id: 'kim',     name: "What's gone?", icon: 'kim',     line: 'One thing vanishes.',       best: (p) => p.drills.kim?.best },
  { id: 'eval',    name: 'Eye Test',     icon: 'eye',     line: 'Your level, 1 to 10.',      best: () => lastEval()?.level },
];
export function games() {
  const p = P();
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button><h1 class="grow">Games</h1></div>
    <div class="games mt16">${GAMES.map((g) => {
      const b = g.best(p);
      const dot = g.id === 'eval' && p.evalInProgress ? '<span class="dot">!</span>' : '';
      return `<button class="game-card" data-act="x" data-x="${g.id}"><span class="gi">${ICON[g.icon]}</span>${dot}
        <b>${esc(g.name)}</b><span class="gl">${esc(g.line)}</span>${b ? `<span class="pill gold gb">${g.id === 'eval' ? 'Level' : 'Best'} ${b}</span>` : ''}</button>`;
    }).join('')}</div>`, { cls: 'games-screen' });
  on(s, {
    back: () => go('hq'),
    x: (b) => { unlockAudio(); const k = b.dataset.x; if (k === 'eval') go('evaluation'); else if (k === 'quick') go('drill', 'glimpse'); else go('drill', k); },
  });
}

/* ---------------- World map ---------------- */
export function campaign() {
  const p = P();
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button><h1 class="grow">Worlds</h1><span class="pill gold">${ICON.star}${totalStars(p)}/150</span></div>
    ${WORLDS.map((w) => {
      const ms = MISSIONS.filter((m) => m.world === w.id);
      const wStars = ms.reduce((a, m) => a + (p.missions[m.id]?.stars || 0), 0);
      const open = missionUnlocked(p, ms[0].index);
      return `<div class="theater mt16" style="${open ? '' : 'opacity:.55'}">
        <div class="theater-head" style="background:${w.color}"><h2>${esc(w.name)}</h2><div class="tstars">${ICON.star}${wStars}/30</div></div>
        <div class="mgrid">${ms.map((m) => {
          const unlocked = missionUnlocked(p, m.index);
          const st = p.missions[m.id]?.stars || 0;
          const isNext = unlocked && !st;
          return `<button class="mnode ${unlocked ? '' : 'locked'} ${isNext ? 'next' : ''}" data-act="m" data-i="${m.index}" aria-label="Level ${m.number}" ${unlocked ? '' : 'aria-disabled="true"'}>
            ${unlocked ? m.number : `<span>${ICON.lock}</span>`}
            ${unlocked && st ? `<span class="ms">${'★'.repeat(st)}${'☆'.repeat(3 - st)}</span>` : ''}</button>`;
        }).join('')}</div></div>`;
    }).join('')}`);
  on(s, {
    back: () => go('hq'),
    m: (b) => {
      const i = Number(b.dataset.i);
      if (!missionUnlocked(P(), i)) { toast('Win the level before it first'); return; }
      go('mission', i);
    },
  });
  setTimeout(() => s.querySelector('.mnode.next')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 350);
}

/* ---------------- Me ---------------- */
export function record() {
  const p = P();
  const stars = totalStars(p);
  const title = titleFor(stars);
  const ev = lastEval();
  const showBadges = levelsDone(p) >= 10 || Object.keys(p.medals).length > 1;
  const tg = (k, label) => `<div class="toggle"><span>${label}</span><button class="switch ${p.settings[k] ? 'on' : ''}" data-act="set" data-k="${k}" aria-label="${label}"></button></div>`;
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
    <div class="row mt12"><div class="me-btn" style="width:68px;height:68px;border-radius:22px"><img src="assets/brand/icon-192.png" alt=""></div>
      <div class="grow"><h1>${esc(p.callsign || 'You')}</h1><div class="eyebrow mt8">${esc(title.name)}</div></div>
      <button class="icon-btn" data-act="rename" aria-label="Change name">✎</button></div>
    <div class="statrow mt16">
      <div class="card stat"><b>${stars}</b><span>Stars</span></div>
      <div class="card stat"><b>${liveStreak()}</b><span>Streak</span></div>
      <div class="card stat"><b>${p.streak.best}</b><span>Best</span></div>
    </div>
    ${isUnlocked(p, 'eval') ? `<button class="card tap row mt16" data-act="${ev ? 'report' : 'eval'}" style="text-align:left;width:100%">
      <div class="display gold" style="font-size:40px;width:56px;text-align:center">${ev ? ev.level : ICON.eye}</div>
      <div class="grow"><h3>Eye Test</h3><p class="note">${ev ? `${esc(levelName(ev))} · ${ev.total}/100` : 'Find your level'}</p></div>${ICON.play}</button>` : ''}
    ${p.stats.runs >= 5 ? `<div class="section-title"><h3>Your eyes</h3></div>
    <div class="card"><div class="skillbars">${Object.keys(SKILLS).map((k) => `<div class="skillbar"><div class="lbl"><span>${SKILLS[k].icon} ${SKILLS[k].name}</span><span>${p.rating[k]}</span></div><div class="bar"><i style="width:${p.rating[k]}%;background:${SKILL_COLORS[k]}"></i></div></div>`).join('')}</div></div>` : ''}
    ${showBadges ? `<div class="section-title"><h3>Badges</h3><span class="eyebrow">${Object.keys(p.medals).length}/${MEDALS.length}</span></div>
    <div class="medals">${MEDALS.map((m) => `<button class="medal ${p.medals[m.id] ? '' : 'locked'}" data-act="medal" data-id="${m.id}"><span class="mi">${m.icon}</span><span class="mn">${esc(m.name)}</span></button>`).join('')}</div>` : ''}
    <div class="section-title"><h3>Settings</h3></div>
    <div class="card" style="padding:4px 14px">
      ${tg('sound', 'Sound')}${tg('haptics', 'Vibration')}${tg('cbSafe', 'Colour-blind friendly')}${tg('reduceMotion', 'Less motion')}
      <div class="toggle" style="border:0"><span>Start over</span><button class="btn ghost small" data-act="reset">Reset</button></div>
    </div>
    <p class="note center mt16">${esc(APP.name)} v${APP.version} · ${esc(APP.studio)}<br>A game for noticing details. Not a medical or IQ test.<br>Your progress stays on this phone.${COUNT.url ? '<br>We count visits and rounds, never who you are. <button class="link" style="display:inline;padding:0;font-size:inherit" data-act="counts">What we count</button>' : ''}</p>`);
  on(s, {
    back: () => go('hq'),
    set: (b) => { const k = b.dataset.k; update((pp) => { pp.settings[k] = !pp.settings[k]; }); b.classList.toggle('on', P().settings[k]); document.documentElement.classList.toggle('reduce-motion', P().settings.reduceMotion); if (k === 'sound' && P().settings.sound) { unlockAudio(); sfx.select(); } },
    medal: (b) => { const m = MEDALS.find((x) => x.id === b.dataset.id); toast(`${m.icon} <b>${esc(m.name)}</b><br><small>${esc(m.desc)}</small>`); },
    counts: () => {
      const off = countOff();
      const mm = modal(`<h2 class="center">What we count</h2>
        <p class="mt8">When someone opens Glimpsy, starts a round, finishes one or sends a challenge, we add 1 to a daily total. We also note which post or app the visit came from.</p>
        <p class="mt8">No name, no ID, no cookies, nothing about your phone. Your internet address is checked for a moment to stop fake counts, and we never save it.</p>
        <div class="col mt16"><button class="btn" data-act="no">OK</button><button class="btn ghost" data-act="flip">${off ? 'Count my visits again' : "Don't count me"}</button></div>`);
      on(mm.el, { no: () => mm.close(), flip: () => { setCountOff(!off); mm.close(); toast(off ? 'Thanks! Your visits count again.' : "Done. This phone isn't counted."); } });
    },
    report: () => showReport(lastEval(), P().evaluations.length > 1 ? P().evaluations[P().evaluations.length - 2] : null),
    eval: () => go('evaluation'),
    rename: () => {
      const mm = modal(`<h2 class="center">Your name</h2><input class="text-input mt16" id="nc" maxlength="14" value="${esc(P().callsign || funName())}"><button class="btn mt16" data-act="ok">${ICON.check} Save</button>`);
      on(mm.el, { ok: () => { const v = cleanName($('#nc', mm.el).value); if (v.length >= 2) { update((pp) => { pp.callsign = v; }); mm.close(); record(); } } });
    },
    reset: () => {
      const mm = modal(`<h2 class="center">Start over?</h2><p class="center mt8">This deletes your stars, streak and badges on this phone. It can't be undone.</p>
        <div class="col mt16"><button class="btn" data-act="no">Keep my progress</button><button class="btn red" data-act="yes">Delete everything</button></div>`);
      on(mm.el, { yes: () => { resetAll(); mm.close(); location.hash = ''; location.reload(); }, no: () => mm.close() });
    },
  });
}

/* Legacy route names from v1 (title screen, onboarding) now land on Home. */
export function titleScreen() { hq(); }
export function onboarding() { hq(); }
export { dailySpec };
