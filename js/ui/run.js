// The core loop, shared by every mode: 3-2-1 → look (10 s, can end early) → picture questions.
import { renderScene, objectSVG, typesIn } from '../engine/scene.js';
import { buildQuestions, pickLures } from '../engine/questions.js';
import { matchRecall, splitEntries } from '../engine/recall.js';
import { OBJECTS } from '../art/registry.js';
import { COLORS } from '../art/palette.js';
import { sfx } from '../core/audio.js';
import { haptic, shake, pop, sleep, reduceMotion, clearFx } from '../core/fx.js';
import { makeRng } from '../core/rng.js';
import { QA } from '../config.js';
import { count } from '../core/count.js';
import { mount, el, esc, on, $, $$, ICON, modal } from './dom.js';
import { mascot } from './mascot.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const NEUTRAL = { num: '?', hour: 12 };
/** An object drawn without giving away its colour or number. */
export function neutralIcon(id) { return objectSVG(id, OBJECTS[id]?.colorable ? 'white' : undefined, NEUTRAL); }

/** Kept for the mini-games: the old camera HUD is gone, so this is now an empty overlay. */
export function hudHtml() { return ''; }

/** Countdown overlay 3-2-1 on top of the current screen. */
export async function countdown(root) {
  const host = el('<div class="countdown"></div>');
  root.appendChild(host);
  for (const n of ['3', '2', '1']) {
    host.innerHTML = `<span>${n}</span>`;
    sfx.beep(); haptic('tick');
    await sleep(reduceMotion() ? 300 : 560);
  }
  host.remove();
  count('play'); // every game starts with this countdown
}

/**
 * Show a scene for `ms`, with a ring timer. The player may end the look early with "I'm ready".
 * opts: { ms, headline, topHtml }
 */
export async function glimpse(scene, { ms = 10000, headline = 'Look closely!', topHtml = '' } = {}) {
  clearFx();
  const C = 119.4; // ring circumference (r = 19)
  const s = mount(`
    ${topHtml}
    <div class="look-head">${mascot('idle', 'sm')}<h2>${esc(headline)}</h2>
      <div class="ring" id="ring"><svg viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="19" fill="none" stroke-width="5"/>
        <circle class="fg" id="ringfg" cx="22" cy="22" r="19" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>
        <b id="tnum">${Math.round(ms / 1000)}</b></div></div>
    <div class="stage" id="stage"><div class="cover">${mascot('peek', 'lg')}</div><div class="shutter"></div></div>
    <div class="spacer"></div>
    <button class="btn ghost mt12" data-act="ready" id="ready" style="visibility:hidden">${ICON.check} I'm ready</button>`, { cls: 'look' });
  const stage = $('#stage', s);
  await countdown(s);
  stage.innerHTML = renderScene(scene) + '<div class="shutter"></div>';
  $('.shutter', stage).classList.add('flash');
  sfx.shutter(); haptic('medium');
  const ring = $('#ringfg', s);
  const anim = ring.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: C }], { duration: ms, easing: 'linear', fill: 'forwards' });
  const tnum = $('#tnum', s);
  const readyBtn = $('#ready', s);
  let t0 = performance.now();
  let early = false;
  setTimeout(() => { readyBtn.style.visibility = 'visible'; }, Math.min(1500, ms / 3));
  on(s, { ready: () => { early = true; } });
  // Locking the phone / switching apps pauses the clock, so a player always gets the full viewing time.
  let hiddenAt = null;
  const onVis = () => {
    if (document.hidden) { hiddenAt = performance.now(); anim.pause(); }
    else if (hiddenAt !== null) { t0 += performance.now() - hiddenAt; hiddenAt = null; anim.play(); }
  };
  document.addEventListener('visibilitychange', onVis);
  let lastShown = Math.round(ms / 1000);
  await new Promise((resolve) => {
    const tick = () => {
      if (early) return resolve();
      const left = ms - (performance.now() - t0);
      const secs = Math.ceil(left / 1000);
      if (secs !== lastShown && secs >= 0) {
        lastShown = secs; tnum.textContent = secs;
        if (secs <= 3 && secs > 0) { sfx.tick(); $('#ring', s).classList.add('low'); pop(tnum); }
      }
      if (hiddenAt !== null) { requestAnimationFrame(tick); return; }
      if (left <= 0) resolve(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  document.removeEventListener('visibilitychange', onVis);
  anim.cancel();
  stage.innerHTML = `<div class="cover">${mascot('peek', 'lg')}</div><div class="shutter flash"></div>`;
  readyBtn.style.visibility = 'hidden';
  tnum.textContent = '0';
  sfx.hide(); haptic('medium');
  await sleep(early ? 250 : 400);
}

/**
 * Picture recall: a 3×3 grid of pictures, some from the scene and some decoys. Tap all you saw.
 * Resolves with the same shape as matchRecall (hits Set, intrusions[], total, empty, dontKnow, skipped)
 * plus `lures` (decoy ids, so later questions never reuse them). Resolves null if quit.
 */
export function pickSeen(scene, { seed = scene.seed, cells = 9 } = {}) {
  return new Promise((resolve) => {
    const rng = makeRng('seen:' + seed);
    const types = typesIn(scene).map((t) => t.id);
    const nPresent = Math.min(types.length, Math.max(3, Math.round(cells * 0.6)));
    const present = rng.sample(types, nPresent);
    const lures = pickLures(scene, cells - present.length, seed);
    const shown = rng.shuffle([...present, ...lures]);
    const picked = new Set();
    const s = mount(`
      <div class="qhead"><button class="icon-btn" data-act="quit" aria-label="Quit">${ICON.close}</button><div class="grow"></div></div>
      <h2 class="center">Tap all you saw</h2>
      <div class="seen-grid">${shown.map((id) => `<button class="opt icon" data-act="t" data-v="${id}" aria-label="${esc(OBJECTS[id].label)}">${neutralIcon(id)}<span>${esc(cap(OBJECTS[id].label))}</span></button>`).join('')}</div>
      <div class="spacer"></div>
      <button class="btn mt16" data-act="done">${ICON.check} Done</button>`);
    if (QA) document.body.dataset.seen = present.join(',');
    on(s, {
      t: (b) => { const v = b.dataset.v; if (picked.has(v)) picked.delete(v); else picked.add(v); b.classList.toggle('on', picked.has(v)); pop(b); },
      done: () => {
        const hits = new Set([...picked].filter((id) => present.includes(id)));
        const intrusions = [...picked].filter((id) => !present.includes(id));
        resolve({ hits, intrusions, total: present.length, empty: picked.size === 0, dontKnow: false, skipped: false, lures, unknown: [] });
      },
      quit: () => confirmQuit(() => resolve(null)),
    });
  });
}

/** Typed recall — no longer in the main loop; kept for an optional hard round. */
export function recallStep(scene, { allowSkip = false, hint = '' } = {}) {
  return new Promise((resolve) => {
    const s = mount(`
      <div class="row"><button class="icon-btn" data-act="quit" aria-label="Quit">${ICON.close}</button></div>
      <h2 class="mt12">What did you see?</h2>
      <p class="mt8">${esc(hint || 'Type each thing. Typos are fine.')}</p>
      <div class="chips" id="chips"></div>
      <div class="recall-input mt12">
        <input id="rin" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="enter" placeholder="red car" maxlength="40">
        <button class="btn teal" data-act="add" aria-label="Add">+</button>
      </div>
      <div class="spacer"></div>
      <div class="col kbd-safe"><button class="btn" data-act="done">Done</button>${allowSkip ? '<button class="link" data-act="skip">Skip</button>' : ''}</div>`);
    const input = $('#rin', s), chips = $('#chips', s);
    const entries = [];
    const addEntry = () => {
      const v = input.value.trim(); if (!v) return;
      for (const part of splitEntries(v)) { entries.push(part); chips.appendChild(el(`<span class="chip">${esc(part)}</span>`)); }
      input.value = ''; sfx.blip(); haptic('tick');
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addEntry(); } });
    on(s, {
      quit: () => confirmQuit(() => resolve(null)),
      add: () => { addEntry(); input.focus(); },
      done: () => { addEntry(); const text = entries.join('\n'); resolve({ ...matchRecall(text, scene), text }); },
      skip: () => resolve({ ...matchRecall('', scene), skipped: true }),
    });
  });
}

/* ---------------- questions ---------------- */
const MYSTERY = new Set(['color', 'number', 'clock']); // prompt picture must not give the answer away

function optionHtml(q, o) {
  if (q.kind === 'color') return `<button class="opt" data-act="pick" data-v="${o.value}"><i class="sw" style="background:${COLORS[o.value]}"></i>${esc(o.label)}</button>`;
  if (q.kind === 'presence') return `<button class="opt" data-act="pick" data-v="${o.value}"><span class="yn" style="color:${o.value === 'yes' ? 'var(--teal)' : 'var(--red)'}">${o.value === 'yes' ? ICON.check : ICON.cross}</span>${esc(o.label)}</button>`;
  if (o.icon) return `<button class="opt icon" data-act="pick" data-v="${o.value}">${objectSVG(o.icon, o.iconColor)}<span>${esc(o.label)}</span></button>`;
  return `<button class="opt" data-act="pick" data-v="${o.value}">${esc(o.label)}</button>`;
}

function answerHtml(q) {
  const o = q.options.find((x) => String(x.value) === String(q.answer));
  if (q.kind === 'locate') return 'See the green square';
  if (q.kind === 'color') return `<i class="sw" style="background:${COLORS[q.answer]}"></i>${esc(o?.label || q.answer)}`;
  if (o?.icon) return `${objectSVG(o.icon, o.iconColor)}${esc(o.label)}`;
  return esc(o ? o.label : String(q.answer));
}
function correctText(q) {
  const o = q.options.find((x) => String(x.value) === String(q.answer));
  if (q.kind === 'locate') return `area ${Number(q.answer) + 1}`;
  return o ? o.label : String(q.answer);
}

/**
 * Ask a question set. opts: { feedback:'instant'|'deferred', confidence:bool, onAnswer }
 * Resolves with answers: [{q, value, correct, sure, ms}] or null if quit.
 */
export function askQuestions(scene, questions, { feedback = 'instant', confidence = false, onAnswer } = {}) {
  return new Promise((resolve) => {
    const answers = [];
    let i = 0, combo = 0;
    const ghost = renderScene(scene, { backdropOnly: true });
    if (QA) document.body.dataset.qset = JSON.stringify(questions.map((q) => ({ kind: q.kind, prompt: q.prompt, target: q.target ?? null, answer: String(q.answer), options: q.options.map((o) => String(o.value)) })));
    const s = mount(`
      <div class="qhead"><button class="icon-btn" data-act="quit" aria-label="Quit">${ICON.close}</button>
        <div class="progress"><i style="width:0%"></i></div><div class="combo" id="combo"></div></div>
      <div id="qbody" class="grow"></div>`);
    const body = $('#qbody', s);
    const bar = $('.progress > i', s);
    const comboEl = $('#combo', s);
    let fb = null;
    let busy = false; // blocks a second tap while an answer is being committed

    const render = () => {
      busy = false;
      const q = questions[i];
      bar.style.width = `${(i / questions.length) * 100}%`;
      const icon = q.icon ? `<div class="qicon ${MYSTERY.has(q.kind) ? 'mystery' : ''}">${MYSTERY.has(q.kind) ? neutralIcon(q.icon) : objectSVG(q.icon, q.iconColor || (OBJECTS[q.icon]?.colorable ? 'white' : undefined), NEUTRAL)}</div>` : '';
      let optsHtml;
      if (q.kind === 'locate') {
        optsHtml = `<div class="grid9"><div class="ghost">${ghost}</div><div class="cells">${q.options.map((o) => `<button data-act="pick" data-v="${o.value}" aria-label="Area ${o.label}"></button>`).join('')}</div></div>`;
      } else {
        const cls = q.options.length === 3 ? 'three' : q.options.length === 2 ? 'two' : '';
        optsHtml = `<div class="opts ${cls}">${q.options.map((o) => optionHtml(q, o)).join('')}</div>`;
      }
      body.innerHTML = `<div class="qcard">${icon}<div class="prompt">${esc(q.prompt)}</div>${optsHtml}<div id="confHost"></div></div>`;
      body.animate?.([{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], { duration: reduceMotion() ? 1 : 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
      body.dataset.t0 = performance.now();
      if (QA) document.body.dataset.answer = String(q.answer);
    };

    const finish = (value, sure) => {
      const q = questions[i];
      const correct = String(value) === String(q.answer);
      const ms = performance.now() - Number(body.dataset.t0);
      answers.push({ q, value, correct, sure, ms });
      onAnswer?.(answers[answers.length - 1]);
      i++;
      if (i >= questions.length) { bar.style.width = '100%'; setTimeout(() => resolve(answers), 250); }
      else render();
    };

    const showInstant = async (btn, value) => {
      if (busy) return; busy = true;
      const q = questions[i];
      const correct = String(value) === String(q.answer);
      const wrap = btn.closest('.opts, .cells');
      wrap.classList.add('locked');
      $$('[data-v]', wrap).forEach((b) => {
        if (String(b.dataset.v) === String(q.answer)) { b.classList.add('right'); if (b.classList.contains('opt')) b.insertAdjacentHTML('beforeend', `<span class="mk">${ICON.check}</span>`); }
        else if (b === btn) { b.classList.add('wrong'); if (b.classList.contains('opt')) b.insertAdjacentHTML('beforeend', `<span class="mk">${ICON.cross}</span>`); }
        else b.classList.add('dim');
      });
      if (q.kind === 'locate') wrap.style.pointerEvents = 'none';
      if (correct) { combo++; sfx.correct(combo); haptic('success'); pop(btn); }
      else { combo = 0; sfx.wrong(); haptic('error'); shake(btn); }
      comboEl.innerHTML = combo >= 2 ? `${ICON.flame}<span>${combo}</span>` : '';
      comboEl.style.display = 'flex'; comboEl.style.alignItems = 'center'; comboEl.style.justifyContent = 'flex-end'; comboEl.style.gap = '2px';
      if (combo >= 2) pop(comboEl);
      fb?.remove();
      fb = el(`<div class="feedback ${correct ? 'ok' : 'bad'}"><div class="badge">${correct ? ICON.check : ICON.cross}</div>
        <div class="grow">${correct ? `<div class="call">${combo >= 3 ? `${combo} in a row!` : 'Got it!'}</div>` : `<div class="call">So close!</div><div class="ans">${answerHtml(q)}</div>`}</div></div>`);
      document.body.appendChild(fb);
      requestAnimationFrame(() => fb.classList.add('in'));
      const f = fb;
      await sleep(correct ? 750 : 1500);
      f.classList.remove('in'); setTimeout(() => f.remove(), 300);
      finish(value, true);
    };

    const askConfidence = (btn, value) => {
      const host = $('#confHost', body);
      $$('[data-v]', body).forEach((b) => b.classList.toggle('picked', b === btn));
      host.innerHTML = `<div class="conf-label">How sure?</div><div class="conf">
        <button class="btn teal small" style="width:100%" data-act="sure" data-v="${value}">Sure</button>
        <button class="btn ghost small" style="width:100%" data-act="unsure" data-v="${value}">Guess</button></div>`;
    };

    on(s, {
      pick: (btn) => {
        const raw = btn.dataset.v;
        const q = questions[i];
        const value = typeof q.answer === 'number' ? Number(raw) : raw;
        sfx.select();
        if (feedback === 'instant') return showInstant(btn, value);
        if (confidence) return askConfidence(btn, value);
        if (busy) return; busy = true;
        $$('[data-v]', body).forEach((b) => b.classList.toggle('picked', b === btn));
        setTimeout(() => finish(value, true), 180);
      },
      sure: (b) => { const q = questions[i]; finish(typeof q.answer === 'number' ? Number(b.dataset.v) : b.dataset.v, true); },
      unsure: (b) => { const q = questions[i]; finish(typeof q.answer === 'number' ? Number(b.dataset.v) : b.dataset.v, false); },
      quit: () => confirmQuit(() => resolve(null)),
    });
    render();
  });
}

export function confirmQuit(onYes, msg = 'This round won\'t count.') {
  const m = modal(`<div class="center">${mascot('oops')}</div><h2 class="center mt8">Stop playing?</h2><p class="center mt8">${esc(msg)}</p>
    <div class="col mt16"><button class="btn" data-act="no">Keep playing</button><button class="btn ghost" data-act="yes">Stop</button></div>`);
  m.el.querySelector('.mascot').style.margin = '0 auto';
  on(m.el, { yes: () => { m.close(); fbCleanup(); onYes(); }, no: () => m.close() });
}
function fbCleanup() { document.querySelectorAll('.feedback').forEach((f) => f.remove()); }

/** Types the player did not pick in recall — later questions focus on what they missed. */
export function missedTypes(scene, recall) {
  const hit = recall?.hits || new Set();
  return new Set(typesIn(scene).map((t) => t.id).filter((id) => !hit.has(id)));
}

/** Review list for the results screen. */
export function reviewHtml(answers) {
  return `<div class="review">${answers.map((a) => {
    const q = a.q;
    const yours = q.kind === 'locate' ? `area ${Number(a.value) + 1}` : (q.options.find((o) => String(o.value) === String(a.value))?.label ?? '—');
    const right = correctText(q);
    return `<div class="r ${a.correct ? 'ok' : 'no'}"><span class="m">${a.correct ? '✓' : '✕'}</span><div class="grow">${esc(q.prompt)}
      <small>${a.correct ? esc(right) : `You: ${esc(yours)} · Answer: ${esc(right)}`}</small></div></div>`;
  }).join('')}</div>`;
}

export { buildQuestions, matchRecall };
