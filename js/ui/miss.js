// "Show the miss": after a round, the picture again with what the player missed circled,
// and any trick picture they fell for shown crossed out. One tap to skip.
import { OBJECTS } from '../art/registry.js';
import { renderScene, objectSVG } from '../engine/scene.js';
import { sfx } from '../core/audio.js';
import { mount, on, esc, ICON } from './dom.js';
import { mascot } from './mascot.js';

/**
 * What to show for a set of answers. Pure: no DOM.
 * circles: scene items the player missed (unique, scene order). tricks: absent objects they said they saw.
 */
export function missMarks(scene, answers) {
  const circled = new Set(), tricks = [];
  const ofType = (id) => scene.items.filter((it) => it.id === id).forEach((it) => circled.add(it.uid));
  const trick = (id) => { if (id && OBJECTS[id] && !scene.items.some((it) => it.id === id) && !tricks.includes(id)) tricks.push(id); };
  for (const a of answers || []) {
    if (!a || a.correct || !a.q) continue;
    const q = a.q;
    if (q.kind === 'presence') { if (q.present) ofType(q.target); else if (a.value === 'yes') trick(q.target); }
    else if (q.kind === 'spot') { ofType(q.target); if (a.value !== null && a.value !== undefined) trick(String(a.value)); }
    else if (q.kind === 'which') { if (a.value !== null && a.value !== undefined) ofType(String(a.value)); } // "not there"? It was.
    else if (q.kind === 'leftOf') q.options.forEach((o) => ofType(String(o.value)));
    else if (q.kind === 'count' && !q.target) { const cat = OBJECTS[q.icon]?.category; scene.items.filter((it) => OBJECTS[it.id]?.category === cat).forEach((it) => circled.add(it.uid)); }
    else if (q.target) ofType(q.target);
  }
  return { circles: scene.items.filter((it) => circled.has(it.uid)), tricks };
}

function ringsSvg(items) {
  return items.map((it) => {
    const b = it.box, pad = 16;
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const rx = Math.max(34, (b.x1 - b.x0) / 2 + pad), ry = Math.max(34, (b.y1 - b.y0) / 2 + pad);
    const e = `cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="none"`;
    return `<g class="miss-ring"><ellipse ${e} stroke="#fff" stroke-width="13"/><ellipse ${e} stroke="#ff6b5e" stroke-width="7"/></g>`;
  }).join('');
}

/** Resolves when the player taps Next (or Skip, or phone Back). Resolves at once if nothing was missed. */
export function showMiss(scene, answers) {
  const { circles, tricks } = missMarks(scene, answers);
  if (!circles.length && !tricks.length) return Promise.resolve(false);
  return new Promise((resolve) => {
    const s = mount(`
      <div class="row"><div class="grow"></div><button class="link" data-act="back" aria-label="Skip">Skip</button></div>
      <div class="look-head">${mascot('oops', 'sm')}<h2>${circles.length ? 'You missed these' : 'Not in the picture!'}</h2></div>
      <div class="stage miss-stage">${renderScene(scene, { extra: ringsSvg(circles) })}</div>
      ${tricks.length ? `<div class="tricks">${circles.length ? '<b>Not there:</b>' : ''}${tricks.slice(0, 4).map((id) => `<span class="trick" data-id="${esc(id)}" aria-label="${esc(OBJECTS[id].label)} was not in the picture">${objectSVG(id)}<i>${ICON.cross}</i></span>`).join('')}</div>` : ''}
      <div class="spacer"></div>
      <button class="btn huge mt12" data-act="next">${ICON.play} Next</button>`, { cls: 'miss' });
    sfx.blip();
    let done = false;
    const end = () => { if (done) return; done = true; resolve(true); };
    on(s, { next: end, back: end });
  });
}
