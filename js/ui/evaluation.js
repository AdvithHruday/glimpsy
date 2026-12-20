// The Eye Test (the monthly evaluation): 5 short rounds → score /100 → Level 1–10 + 5-skill profile.
// No feedback during the test; scoring (engine/scoring.js) is unchanged from v1.
import { TUNING, APP } from '../config.js';
import { generateScene } from '../engine/scene.js';
import { buildQuestions, SKILLS } from '../engine/questions.js';
import { recallScore } from '../engine/recall.js';
import { scoreEvaluation, trainingPlan } from '../engine/scoring.js';
import { LEVELS } from '../data/progression.js';
import { P, update, today, daysBetween } from '../core/store.js';
import { freshSeed, makeRng } from '../core/rng.js';
import { sfx } from '../core/audio.js';
import { confetti, countUp, haptic, sleep } from '../core/fx.js';
import { mount, on, esc, $, ICON, modal } from './dom.js';
import { glimpse, pickSeen, askQuestions, missedTypes } from './run.js';
import { mascot } from './mascot.js';
import { runFlicker, runRadar } from './drills.js';
import { applyRun, celebrate } from './rewards.js';
import { go } from './router.js';
import { isUnlocked } from '../data/missions.js';
import { shareText } from './modes.js';

export const ROUNDS = [
  { key: 'recon',   name: 'What was there?', icon: 'eye',     desc: 'Look, then tap all you saw.' },
  { key: 'layout',  name: 'Where was it?',   icon: 'map',     desc: 'Remember where things were.' },
  { key: 'trick',   name: 'Not fooled',      icon: 'check',   desc: 'Some pictures were never there.' },
  { key: 'flicker', name: 'Flicker',         icon: 'flicker', desc: 'Spot what changes.' },
  { key: 'radar',   name: 'Radar',           icon: 'radar',   desc: 'Remember the lights.' },
];

export const SKILL_COLORS = { memory: '#ffb703', detail: '#2f7dff', spatial: '#22c55e', change: '#ff8a3d', discipline: '#a855f7' };

export function lastEval() { const e = P().evaluations; return e.length ? e[e.length - 1] : null; }
export function evalDaysLeft() {
  const l = lastEval();
  if (!l) return 0;
  return Math.max(0, TUNING.evalCooldownDays - daysBetween(l.date, today()));
}

/** Entry screen: explains the evaluation, or shows when the next official one is available. */
export function evaluationIntro() {
  const ip = P().evalInProgress;
  const left = evalDaysLeft();
  const l = lastEval();
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="back" aria-label="Back">${ICON.back}</button></div>
    <div class="game-intro mt12"><div class="demo">${ICON.eye}</div><h1>Eye Test</h1>
      <p style="font-size:18px">5 quick rounds. Get your level, 1 to 10.<br>Answers show at the end.</p></div>
    <div class="col mt16">${ROUNDS.map((r, i) => `<div class="card row" style="padding:10px 14px"><div class="display gold" style="width:24px;font-size:20px">${i + 1}</div><span style="width:26px;height:26px;color:var(--blue)">${ICON[r.icon]}</span><b class="grow">${r.name}</b></div>`).join('')}</div>
    <div class="spacer"></div>
    <div class="col mt16">
      ${ip ? `<button class="btn huge" data-act="resume">${ICON.play} Keep going · ${ip.round + 1}/5</button>` : left > 0
        ? `<div class="card center"><p>Next official test in</p><div class="display gold" style="font-size:34px">${left} day${left === 1 ? '' : 's'}</div></div>
           <button class="btn ghost" data-act="practice">Practice (not saved)</button>`
        : `<button class="btn huge" data-act="start">${ICON.play} Start</button>`}
      ${l ? '<button class="link" data-act="report">Last result</button>' : ''}
    </div>`);
  on(s, {
    back: () => go('games'),
    start: () => startEval(false),
    practice: () => startEval(true),
    resume: () => { update((p) => { p.evalInProgress.tries = (p.evalInProgress.tries || 0) + 1; }); runEval(); },
    report: () => showReport(lastEval(), null),
  });
}

function startEval(practice) {
  update((p) => { p.evalInProgress = { seed: 'eval-' + freshSeed(), round: 0, rounds: {}, practice, started: Date.now() }; });
  runEval();
}

async function interstitial(i) {
  const r = ROUNDS[i];
  return new Promise((resolve) => {
    const s = mount(`
      <div class="roundbar">${ROUNDS.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'cur' : ''}"></i>`).join('')}</div>
      <div class="spacer"></div>
      <div class="game-intro"><div class="pill blue">Round ${i + 1} of 5</div><div class="demo">${ICON[r.icon]}</div><h1>${r.name}</h1>
        <p style="font-size:18px">${r.desc}</p></div>
      <div class="spacer"></div>
      <div class="col"><button class="btn huge" data-act="go">${ICON.play} Go</button><button class="link" data-act="later">Finish later</button></div>`);
    on(s, { go: () => resolve(true), later: () => resolve(false) });
  });
}

async function runEval() {
  const st = () => P().evalInProgress;
  const seed = st().seed + (st().tries ? ':t' + st().tries : ''); // resumed rounds get fresh scenes
  const rng = makeRng(seed);
  const themesA = rng.shuffle(['market', 'street', 'harbor']);
  const themesB = rng.shuffle(['airbase', 'camp', 'safehouse']);
  const saveRound = (key, data) => update((p) => { p.evalInProgress.rounds[key] = data; p.evalInProgress.round++; });

  while (st() && st().round < ROUNDS.length) {
    const i = st().round;
    if (!(await interstitial(i))) return go('games');
    const key = ROUNDS[i].key;
    const label = `Round ${i + 1}/5`;
    if (key === 'recon') {
      const scene = generateScene({ seed: seed + ':r1', theme: themesA[0], count: 10, maxPerType: 1 });
      await glimpse(scene, { ms: TUNING.glimpseMs, headline: label });
      const rec = await pickSeen(scene, { seed: seed + ':seen', cells: 9 });
      if (!rec) return go('games');
      const qs = buildQuestions(scene, { n: 5, seed: seed + ':q1', focus: missedTypes(scene, rec), avoid: rec.lures, cbSafe: P().settings.cbSafe, mix: { color: 3, number: 1, count: 1 } });
      const ans = await askQuestions(scene, qs, { feedback: 'deferred' });
      if (!ans) return go('games');
      saveRound(key, { recall: recallScore(rec), hits: rec.hits.size, total: rec.total, intrusions: rec.intrusions.length, dontKnow: rec.dontKnow,
        answers: ans.map((a) => ({ correct: a.correct, sure: a.sure })) });
    } else if (key === 'layout') {
      const scene = generateScene({ seed: seed + ':r2', theme: themesB[0], count: 9, maxPerType: 1 });
      await glimpse(scene, { ms: TUNING.glimpseMs, headline: label });
      const qs = buildQuestions(scene, { n: 5, seed: seed + ':q2', cbSafe: P().settings.cbSafe, mix: { locate: 3, leftOf: 2 } });
      const ans = await askQuestions(scene, qs, { feedback: 'deferred' });
      if (!ans) return go('games');
      saveRound(key, { answers: ans.map((a) => ({ correct: a.correct, sure: a.sure })) });
    } else if (key === 'trick') {
      const scene = generateScene({ seed: seed + ':r3', theme: themesB[1], count: 9, maxPerType: 1 });
      await glimpse(scene, { ms: TUNING.glimpseMs, headline: label });
      const qs = buildQuestions(scene, { n: 6, seed: seed + ':q3', mix: { yes: 3, no: 3 }, fallbacks: ['presence'] });
      const ans = await askQuestions(scene, qs, { feedback: 'deferred' });
      if (!ans) return go('games');
      saveRound(key, { answers: ans.map((a) => ({ correct: a.correct, sure: a.sure, present: a.q.present })) });
    } else if (key === 'flicker') {
      const tr = await runFlicker({ trials: 3, count: 9, label, evalMode: true, seedBase: seed + ':fl' });
      if (!tr) return go('games');
      saveRound(key, { trials: tr.map((t) => ({ found: t.found, ms: Math.round(t.ms) })) });
    } else if (key === 'radar') {
      const r = await runRadar({ label, start: 3 });
      if (!r) return go('games');
      saveRound(key, { span: r.span });
    }
  }
  finishEval();
}

function finishEval() {
  const ip = P().evalInProgress;
  const result = scoreEvaluation(ip.rounds);
  const entry = { date: today(), ...result, practice: !!ip.practice, v: 2 }; // v2: picture-tap recall, no confidence
  const prev = lastEval();
  update((p) => {
    p.evalInProgress = null;
    if (!entry.practice) {
      p.evaluations.push(entry);
      for (const k of Object.keys(result.skills)) p.rating[k] = Math.round(result.skills[k] * 5);
      if (ip.rounds.radar) p.stats.spanBest = Math.max(p.stats.spanBest, ip.rounds.radar.span);
    }
  });
  const res = applyRun({ xp: entry.practice ? 60 : 150, correct: 0, total: 0, recallHits: ip.rounds.recon?.hits || 0, recallIntrusions: ip.rounds.recon?.intrusions || 0 });
  revealSequence(entry, prev && !entry.practice ? prev : null, res);
}

/** Dramatic reveal → full report. */
async function revealSequence(entry, prev, res) {
  const s = mount(`<div class="spacer"></div><div class="center">${mascot('wow', 'lg')}
    <h2 class="mt16" id="scan">Counting</h2></div><div class="spacer"></div>`);
  s.querySelector('.mascot').style.margin = '0 auto';
  for (let i = 0; i < 4; i++) { sfx.blip(); haptic('tick'); $('#scan', s).textContent = 'Counting' + '.'.repeat(i); await sleep(360); }
  sfx.levelup(); haptic('success');
  showReport(entry, prev, res);
}

function radarChart(skills, prevSkills) {
  const keys = ['memory', 'detail', 'spatial', 'change', 'discipline'];
  const cx = 150, cy = 150, R = 110;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v]; };
  const poly = (vals) => vals.map((v, i) => pt(i, v).map((x) => x.toFixed(1)).join(',')).join(' ');
  const rings = [0.25, 0.5, 0.75, 1].map((k) => `<polygon points="${poly(keys.map(() => k))}" fill="none" stroke="rgba(35,48,78,.12)" stroke-width="1"/>`).join('');
  const spokes = keys.map((_, i) => { const [x, y] = pt(i, 1); return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="rgba(35,48,78,.1)"/>`; }).join('');
  const labels = keys.map((k, i) => { const [x, y] = pt(i, 1.2); return `<text x="${x}" y="${y + 4}" text-anchor="middle" fill="#5d6886" font-family="ui-rounded, Nunito, Segoe UI, sans-serif" font-weight="800" font-size="13">${SKILLS[k].name}</text>`; }).join('');
  const prevPoly = prevSkills ? `<polygon points="${poly(keys.map((k) => prevSkills[k] / 20))}" fill="none" stroke="rgba(35,48,78,.4)" stroke-dasharray="4 4" stroke-width="2"/>` : '';
  const cur = poly(keys.map((k) => Math.max(0.04, skills[k] / 20)));
  return `<svg viewBox="-34 0 368 300" class="radar-wrap">${rings}${spokes}${prevPoly}
    <polygon points="${cur}" fill="rgba(255,183,3,.25)" stroke="#ffb703" stroke-width="3" stroke-linejoin="round"/>
    ${keys.map((k, i) => { const [x, y] = pt(i, Math.max(0.04, skills[k] / 20)); return `<circle cx="${x}" cy="${y}" r="5" fill="${SKILL_COLORS[k]}" stroke="#fff" stroke-width="2"/>`; }).join('')}
    ${labels}</svg>`;
}

function levelBadge(level, name) {
  return `<div class="levelbadge"><svg viewBox="0 0 100 100"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27" fill="#fff4d6" stroke="#ffb703" stroke-width="4" stroke-linejoin="round"/>
    <polygon points="50,11 86,31 86,69 50,89 14,69 14,31" fill="none" stroke="rgba(228,143,0,.3)" stroke-width="1.5"/></svg>
    <div class="n">${level}</div><div class="t">${esc(name)}</div></div>`;
}

/** Current name for an Eye Test level (v1 results stored the old names). */
export const levelName = (e) => (LEVELS.find((l) => l.n === e.level) || {}).name || e.levelName || '';
const DRILL_UNLOCK = { glimpse: 'quick', flicker: 'flicker', radar: 'radar', kim: 'kim' };

export function showReport(entry, prevIn, res = null) {
  // v2 recall is picture taps and has no confidence step, so v1 and v2 scores are not comparable.
  const prev = prevIn && (prevIn.v || 1) === (entry.v || 1) ? prevIn : null;
  const skills = entry.skills;
  const sorted = Object.entries(skills).sort((a, b) => b[1] - a[1]);
  const best = sorted[0], worst = sorted[sorted.length - 1];
  const plan = trainingPlan(skills).filter((pl) => isUnlocked(P(), DRILL_UNLOCK[pl.drill] || pl.drill));
  const nextLevel = LEVELS.find((l) => l.n === entry.level + 1);
  const toNext = nextLevel ? nextLevel.min - entry.total : 0;
  const trend = prev ? entry.total - prev.total : null;
  const s = mount(`
    <div class="row"><button class="icon-btn" data-act="home" aria-label="Home">${ICON.home}</button><div class="grow"></div>${entry.practice ? '<span class="pill">Practice</span>' : `<span class="pill gold">${esc(entry.date)}</span>`}</div>
    <div class="result-hero mt12">
      <h2>Your Eye Test level</h2>
      ${levelBadge(entry.level, levelName(entry))}
      <div class="big-score"><span id="tot">0</span><small>/100</small></div>
      ${trend !== null ? `<div class="pill ${trend >= 0 ? 'teal' : 'red'} mt8">${trend >= 0 ? '▲' : '▼'} ${Math.abs(trend)} since ${esc(prev.date)}</div>` : ''}
      ${nextLevel ? `<p class="mt8">${toNext} point${toNext === 1 ? '' : 's'} to level ${nextLevel.n}</p>` : '<p class="mt8 gold">Top level!</p>'}
    </div>
    <div class="card mt16">${radarChart(skills, prev?.skills)}${prev ? '<p class="note center">Dashed line: last time</p>' : ''}</div>
    <div class="card mt16"><div class="skillbars">${Object.keys(SKILLS).map((k) => `
      <div class="skillbar"><div class="lbl"><span>${SKILLS[k].icon} ${SKILLS[k].name}</span><span>${skills[k]}/20${prev ? ` <small class="${skills[k] - prev.skills[k] >= 0 ? 'teal' : 'red'}">${skills[k] - prev.skills[k] >= 0 ? '+' : ''}${skills[k] - prev.skills[k]}</small>` : ''}</span></div>
      <div class="bar"><i data-w="${(skills[k] / 20) * 100}" style="width:0;background:${SKILL_COLORS[k]}"></i></div>
      <p class="note mt8">${SKILLS[k].blurb}</p></div>`).join('')}</div></div>
    <div class="card mt16"><p style="color:var(--text);font-weight:700">Best at: <b class="teal">${SKILLS[best[0]].name}</b><br>Practise: <b class="gold">${SKILLS[worst[0]].name}</b></p>
</div>
    ${plan.length ? '<div class="section-title"><h3>Try next</h3></div>' : ''}
    <div class="col">${plan.map((pl, i) => `<button class="card tap row" data-act="drill" data-d="${pl.drill}" style="text-align:left"><div class="display gold" style="font-size:22px;width:26px">${i + 1}</div>
      <div class="grow"><b>${esc(SKILLS[pl.skill].name)} · ${pl.value}/20</b><p class="note">${esc(pl.why)}</p></div>${ICON.play}</button>`).join('')}</div>
    <p class="note mt16">Next official test in ${TUNING.evalCooldownDays} days. A game for noticing details, not a medical or IQ test.</p>
    <div class="col mt24"><button class="btn huge" data-act="share">${ICON.share} Share my level</button><button class="link" data-act="home">Home</button></div>`);
  countUp($('#tot', s), entry.total, { ms: 1200 });
  setTimeout(() => s.querySelectorAll('.bar i').forEach((b) => { b.style.width = b.dataset.w + '%'; }), 300);
  if (res) { setTimeout(() => { sfx.levelup(); confetti({ count: 180 }); celebrate(res); }, 900); }
  on(s, {
    home: () => go('hq'),
    drill: (b) => go('drill', b.dataset.d),
    share: () => shareText(`${APP.name} Eye Test: level ${entry.level} · ${levelName(entry)} (${entry.total}/100)\nWhat's your level? ${APP.url}`, 'Copied! Paste it anywhere.'),
  });
}
