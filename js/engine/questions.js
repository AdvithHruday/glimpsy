// Question generator — every question is derived from the scene graph, so each has exactly one true answer.
import { OBJECTS, OBJECT_LIST } from '../art/registry.js';
import { COLOR_NAMES } from '../art/palette.js';
import { makeRng } from '../core/rng.js';
import { typesIn, themeVocabulary, confusableWith, cellOf } from './scene.js';

export const SKILLS = {
  memory:     { name: 'Memory',     icon: '🧠', blurb: 'How much of a picture you remember.' },
  detail:     { name: 'Detail',     icon: '🔍', blurb: 'Colours, numbers and counts.' },
  spatial:    { name: 'Where',      icon: '📍', blurb: 'Where things were.' },
  change:     { name: 'Change',     icon: '✨', blurb: 'Spotting what is different.' },
  discipline: { name: 'Not fooled', icon: '🛡️', blurb: 'Not "seeing" things that were never there.' },
};

const CAT_WORDS = {
  person: ['person', 'people'], vehicle: ['vehicle', 'vehicles'], animal: ['animal', 'animals'],
  aircraft: ['aircraft', 'aircraft'], boat: ['boat or ship', 'boats and ships'],
};

const the = (o) => `the ${o.label}`;
// Plural-only nouns ("glasses", "keys") need "a pair of …" / "were" to read naturally.
export const UNIT = { glasses: 'pair', scissors: 'pair', binoculars: 'pair', boots: 'pair', headphones: 'pair', dice: 'pair', keys: 'set' };
const isPl = (o) => !!UNIT[o.id] && !o.colorPart;
const be = (o) => (isPl(o) ? 'were' : 'was');
const aOne = (o) => (UNIT[o.id] ? `a ${UNIT[o.id]} of ${o.label}` : `${/^[aeiou]/i.test(o.label) ? 'an' : 'a'} ${o.label}`);
// Objects whose fixed-colour parts are large (lenses) ask about the coloured part explicitly.
const COLOR_ASK = { glasses: 'were the frames of the glasses' };
const many = (o) => (UNIT[o.id] ? `${UNIT[o.id]}s of ${o.label}` : o.plural);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (o, n) => (n === 1 ? o.label : o.plural);

/** Colour options: correct + 3 distractors; colour-blind mode never pairs red with green. */
// The random draws here are the same with or without colour-blind mode, so a friend's challenge (or the Daily)
// asks the same questions in the same order whatever either player's setting: only the wrong colours differ.
const CB_CLASH = { red: ['green', 'orange'], green: ['red', 'orange'], orange: ['red', 'green'], blue: ['purple'], purple: ['blue'] };
function colorOptions(rng, correct, allowed, cbSafe) {
  const pool = allowed.filter((c) => c !== correct);
  const picks = rng.sample(pool, 3);
  if (cbSafe) {
    const bad = (c, others) => (CB_CLASH[correct] || []).includes(c) || (c === 'green' && others.includes('red')) || (c === 'red' && others.includes('green'));
    for (let i = 0; i < picks.length; i++) {
      const others = picks.filter((x, j) => j !== i && x);
      if (!bad(picks[i], others)) continue;
      const alt = pool.find((c) => !picks.includes(c) && !bad(c, others));
      picks[i] = alt || null; // no safe colour left: drop this option
    }
  }
  return rng.shuffle([correct, ...picks]).filter(Boolean).map((c) => ({ value: c, label: cap(c), swatch: c }));
}

function numberOptions(rng, n, min = 0) {
  const offset = rng.int(0, 3);
  let start = Math.max(min, n - offset);
  return [0, 1, 2, 3].map((i) => start + i).map((v) => ({ value: v, label: String(v) }));
}

function numOptions(rng, n) {
  const s = new Set([n]);
  const swap = n >= 10 && n % 10 !== Math.floor(n / 10) ? (n % 10) * 10 + Math.floor(n / 10) : null;
  if (swap && swap >= 2) s.add(swap);
  const near = [n + 1, n - 1, n + 10, n - 10, n + 2, n - 2].filter((v) => v >= 2 && v <= 99);
  for (const v of rng.shuffle(near)) { if (s.size >= 3) break; s.add(v); }
  while (s.size < 4) s.add(rng.int(2, 99));
  return rng.shuffle([...s]).map((v) => ({ value: v, label: String(v) }));
}

/** An absent object that is believable for the theme and not confusable with anything present. */
function pickLure(rng, scene, exclude = new Set()) {
  const present = new Set(scene.items.map((i) => i.id));
  const banned = new Set(exclude);
  for (const id of present) { banned.add(id); confusableWith(id).forEach((x) => banned.add(x)); }
  let pool = themeVocabulary(scene.theme).filter((o) => !banned.has(o.id));
  if (pool.length < 2) pool = OBJECT_LIST.filter((o) => !banned.has(o.id) && o.themes.length);
  return pool.length ? rng.pick(pool) : null;
}

/**
 * Build a question set.
 * opts: { n=10, seed, focus: Set(ids) prefer these as targets (items the player missed),
 *         cbSafe, mix: { color, count, number, presence, which, locate, leftOf } }
 */
export function buildQuestions(scene, opts = {}) {
  const n = opts.n ?? 10;
  const rng = makeRng('q:' + (opts.seed ?? scene.seed));
  const types = typesIn(scene);
  const focus = opts.focus || new Set();
  const avoid = new Set(opts.avoid || []); // ids already shown as decoys (e.g. picture-recall grid) — never reuse as lures
  const lure = (ex = new Set()) => { const l = pickLure(rng, scene, new Set([...avoid, ...ex])); if (l) avoid.add(l.id); return l; };
  const usedTargets = new Map(); // id -> times used as a target
  const qs = [];
  const prefer = (list) => {
    // missed items first, then least-used targets, then random
    return rng.shuffle(list).sort((a, b) =>
      (focus.has(b.id) - focus.has(a.id)) || ((usedTargets.get(a.id) || 0) - (usedTargets.get(b.id) || 0)));
  };
  const use = (id) => usedTargets.set(id, (usedTargets.get(id) || 0) + 1);

  const makers = {
    color: () => {
      const c = prefer(types.filter((t) => t.n === 1 && OBJECTS[t.id].colorable && !usedTargets.has('c:' + t.id)));
      if (!c.length) return null;
      const t = c[0]; const o = OBJECTS[t.id]; const it = t.items[0];
      use(t.id); usedTargets.set('c:' + t.id, 1);
      const what = COLOR_ASK[o.id] || (o.colorPart ? `was ${the(o)}'s ${o.colorPart}` : `${be(o)} ${the(o)}`);
      return { kind: 'color', skill: 'detail', target: t.id, prompt: `What colour ${what}?`,
        icon: t.id, options: colorOptions(rng, it.color, o.colors, opts.cbSafe), answer: it.color };
    },
    count: () => {
      const multi = types.filter((t) => t.n >= 2 && !usedTargets.has('n:' + t.id));
      const cats = {};
      for (const it of scene.items) { const cat = OBJECTS[it.id].category; if (CAT_WORDS[cat]) cats[cat] = (cats[cat] || 0) + 1; }
      const catChoices = Object.entries(cats).filter(([c, k]) => k >= 2 && !usedTargets.has('cat:' + c));
      if (multi.length && (rng.chance(0.6) || !catChoices.length)) {
        const t = rng.pick(multi); const o = OBJECTS[t.id];
        usedTargets.set('n:' + t.id, 1); use(t.id);
        return { kind: 'count', skill: 'detail', target: t.id, prompt: `How many ${many(o)} were there?`, icon: t.id,
          options: numberOptions(rng, t.n, 1), answer: t.n };
      }
      if (catChoices.length) {
        const [cat, k] = rng.pick(catChoices);
        usedTargets.set('cat:' + cat, 1);
        // picture: one example from that group in the scene (e.g. a person for "how many people")
        const ex = scene.items.find((it) => OBJECTS[it.id].category === cat);
        return { kind: 'count', skill: 'detail', prompt: `How many ${CAT_WORDS[cat][1]} in total?`, icon: ex.id, iconColor: ex.color,
          options: numberOptions(rng, k, 1), answer: k };
      }
      return null;
    },
    number: () => {
      const c = prefer(types.filter((t) => t.n === 1 && (OBJECTS[t.id].numbered || OBJECTS[t.id].clock) && !usedTargets.has('#:' + t.id)));
      if (!c.length) return null;
      const t = c[0]; const o = OBJECTS[t.id]; const it = t.items[0];
      usedTargets.set('#:' + t.id, 1); use(t.id);
      if (o.clock) {
        const hours = new Set([it.hour]);
        const near = [it.hour + 1, it.hour - 1, it.hour + 6, it.hour + 3, it.hour - 3].map((h) => ((h - 1 + 120) % 12) + 1);
        for (const h of rng.shuffle(near)) { if (hours.size >= 4) break; hours.add(h); }
        return { kind: 'clock', skill: 'detail', target: t.id, prompt: `What time did ${the(o)} show?`, icon: t.id,
          options: rng.shuffle([...hours]).map((h) => ({ value: h, label: `${h} o'clock` })), answer: it.hour };
      }
      return { kind: 'number', skill: 'detail', target: t.id, prompt: `What number was on ${the(o)}?`, icon: t.id,
        options: numOptions(rng, it.num), answer: it.num };
    },
    yes: () => makers.presence(true),
    no: () => makers.presence(false),
    presence: (force) => {
      const wantYes = force === undefined ? rng.chance(0.5) : force;
      if (wantYes) {
        const c = prefer(types.filter((t) => !usedTargets.has('p:' + t.id)));
        if (c.length) {
          const t = c[0]; usedTargets.set('p:' + t.id, 1); use(t.id);
          const o = OBJECTS[t.id];
          return { kind: 'presence', skill: 'discipline', target: t.id, present: true,
            prompt: 'Was this in the picture?', icon: t.id, iconColor: t.items[0].color,
            options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }], answer: 'yes' };
        }
      }
      const lu = lure();
      if (!lu) return null;
      return { kind: 'presence', skill: 'discipline', target: lu.id, present: false,
        prompt: 'Was this in the picture?', icon: lu.id, iconColor: lu.colorable ? rng.pick(lu.colors) : undefined,
        options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }], answer: 'no' };
    },
    which: () => {
      // "Which of these was NOT in the scene?" — 3 present + 1 believable absent
      if (types.length < 3 || usedTargets.has('which')) return null;
      usedTargets.set('which', 1);
      const present = rng.sample(types, 3).map((t) => t.id);
      const lw = lure();
      if (!lw) return null;
      const colorFor = (id) => { const t = types.find((x) => x.id === id); return t ? t.items[0].color : undefined; };
      const opts2 = rng.shuffle([...present, lw.id]).map((id) => ({ value: id, label: cap(OBJECTS[id].label), icon: id, iconColor: colorFor(id) || (OBJECTS[id].colorable ? rng.pick(OBJECTS[id].colors) : undefined) }));
      return { kind: 'which', skill: 'memory', prompt: 'Which one was NOT there?', options: opts2, answer: lw.id };
    },
    spot: () => {
      // "Which one did you see?" — 1 present + 2 absent pictures. The gentlest question: pure recognition.
      const c = prefer(types.filter((t) => !usedTargets.has('s:' + t.id)));
      if (!c.length) return null;
      const t = c[0]; usedTargets.set('s:' + t.id, 1); use(t.id);
      const a = lure(), b = a && lure(new Set([a.id]));
      if (!a || !b) return null;
      const col = (o) => (o.colorable ? rng.pick(o.colors) : undefined);
      const options = rng.shuffle([
        { value: t.id, label: cap(OBJECTS[t.id].label), icon: t.id, iconColor: t.items[0].color },
        { value: a.id, label: cap(a.label), icon: a.id, iconColor: col(a) },
        { value: b.id, label: cap(b.label), icon: b.id, iconColor: col(b) },
      ]);
      return { kind: 'spot', skill: 'memory', target: t.id, prompt: 'Which one did you see?', options, answer: t.id };
    },
    locate: () => {
      const c = prefer(types.filter((t) => t.n === 1 && cellOf(t.items[0]) !== null && !usedTargets.has('g:' + t.id)));
      if (!c.length) return null;
      const t = c[0]; usedTargets.set('g:' + t.id, 1); use(t.id);
      const o = OBJECTS[t.id];
      return { kind: 'locate', skill: 'spatial', target: t.id, prompt: `Where ${be(o)} ${the(o)}?`, icon: t.id,
        options: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((v) => ({ value: v, label: String(v + 1) })), answer: cellOf(t.items[0]) };
    },
    leftOf: () => {
      const singles = types.filter((t) => t.n === 1);
      const pairs = [];
      for (let i = 0; i < singles.length; i++) for (let j = i + 1; j < singles.length; j++) {
        const a = singles[i].items[0], b = singles[j].items[0];
        const ax = (a.box.x0 + a.box.x1) / 2, bx = (b.box.x0 + b.box.x1) / 2;
        if (Math.abs(ax - bx) > 140) pairs.push([singles[i], singles[j], ax < bx]);
      }
      const fresh = pairs.filter(([a, b]) => !usedTargets.has('lr:' + a.id + b.id));
      if (!fresh.length) return null;
      const [a, b, aLeft] = rng.pick(fresh);
      usedTargets.set('lr:' + a.id + b.id, 1);
      const askLeft = rng.chance(0.5);
      const ans = askLeft ? (aLeft ? a.id : b.id) : (aLeft ? b.id : a.id);
      return { kind: 'leftOf', skill: 'spatial', prompt: `Which was further ${askLeft ? "left" : "right"}?`,
        options: rng.shuffle([a.id, b.id]).map((id) => ({ value: id, label: cap(OBJECTS[id].label), icon: id, iconColor: types.find((t) => t.id === id).items[0].color })),
        answer: ans };
    },
  };

  const mix = opts.mix || { color: 2, number: 1, count: 1, presence: 2, which: 1, locate: 2, leftOf: 1 };
  const plan = [];
  for (const [k, v] of Object.entries(mix)) for (let i = 0; i < v; i++) plan.push(k);
  // fill order: planned kinds, then fallbacks until we have n
  const fallbacks = opts.fallbacks || ['color', 'presence', 'locate', 'leftOf', 'count', 'number', 'presence', 'color', 'locate', 'presence'];
  for (const k of plan) { if (qs.length >= n) break; const q = makers[k](); if (q) qs.push(q); }
  let g = 0;
  const lastResort = ['spot', 'presence', 'color', 'count', 'locate', 'which', 'leftOf', 'number'];
  while (qs.length < n && g < 60) { const k = g < 40 ? fallbacks[g % fallbacks.length] : lastResort[g % lastResort.length]; const q = makers[k](); if (q) qs.push(q); g++; }
  return rng.shuffle(qs).map((q, i) => ({ ...q, n: i + 1 }));
}

/** k believable decoys for a scene (theme objects that are absent and not confusable with anything present). */
export function pickLures(scene, k, seed = scene.seed) {
  const rng = makeRng('lures:' + seed);
  const out = [];
  for (let i = 0; i < k; i++) { const l = pickLure(rng, scene, new Set(out)); if (!l) break; out.push(l.id); }
  return out;
}
