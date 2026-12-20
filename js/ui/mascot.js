// "Ace", the round eagle mascot: the studio's eagle rebuilt from circles so it reads as friendly.
// Poses: idle, cheer, wow, oops, wave, peek (wings over eyes — used while the scene is hidden).
const INK = '#2b2440';
const S = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;

function eyes(pose) {
  if (pose === 'cheer') {
    return `<path d="M31 42 Q38 32 45 42" fill="none" ${S} stroke-width="4"/><path d="M55 42 Q62 32 69 42" fill="none" ${S} stroke-width="4"/>`;
  }
  if (pose === 'peek') return '';
  const r = pose === 'wow' ? 6 : 4.6;
  const dx = pose === 'oops' ? -2 : 0, dy = pose === 'oops' ? 1.5 : 0.5;
  const eye = (cx) => `<circle cx="${cx}" cy="40" r="9.5" fill="#fff" ${S}/>
    <circle cx="${cx + dx}" cy="${40 + dy}" r="${r}" fill="${INK}"/><circle cx="${cx + dx + 1.8}" cy="${38.4 + dy}" r="1.7" fill="#fff"/>
    <ellipse class="lid" cx="${cx}" cy="40" rx="10.2" ry="10.2" fill="#fff" ${S}/>`;
  return eye(38) + eye(62);
}

export function mascotSVG(pose = 'idle') {
  const up = pose === 'cheer';
  const wingL = pose === 'peek'
    ? `<ellipse cx="38" cy="41" rx="15" ry="10" fill="#7a4c30" ${S} transform="rotate(-18 38 41)"/>`
    : `<ellipse cx="19" cy="${up ? 50 : 64}" rx="9" ry="16" fill="#7a4c30" ${S} transform="rotate(${up ? 48 : 18} 19 ${up ? 50 : 64})"/>`;
  const wingR = pose === 'peek'
    ? `<ellipse cx="62" cy="41" rx="15" ry="10" fill="#7a4c30" ${S} transform="rotate(18 62 41)"/>`
    : `<g class="wingR"><ellipse cx="81" cy="${up ? 50 : 64}" rx="9" ry="16" fill="#7a4c30" ${S} transform="rotate(${up ? -48 : -18} 81 ${up ? 50 : 64})"/></g>`;
  const mouth = pose === 'wow' ? `<ellipse cx="50" cy="58" rx="3.6" ry="3" fill="#7a2a1c"/>` : '';
  const sweat = pose === 'oops' ? `<path d="M78 22 Q83 30 78 33 Q73 30 78 22 Z" fill="#7cc4ff" ${S} stroke-width="2"/>` : '';
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <ellipse cx="50" cy="96" rx="26" ry="3.5" fill="#23304e" opacity=".12"/>
    <ellipse cx="41" cy="92" rx="6" ry="3.5" fill="#ffb703" ${S} stroke-width="2.4"/><ellipse cx="59" cy="92" rx="6" ry="3.5" fill="#ffb703" ${S} stroke-width="2.4"/>
    <path d="M38 19 Q44 7 50 16 Q56 7 62 19 Z" fill="#8a5a3c" ${S}/>
    <circle cx="50" cy="58" r="33" fill="#8a5a3c" ${S}/>
    <ellipse cx="50" cy="70" rx="19" ry="17" fill="#f3d9b1"/>
    <ellipse cx="50" cy="41" rx="28" ry="23" fill="#ffffff" ${S}/>
    ${pose === 'peek' ? '' : wingL}${pose === 'peek' ? '' : wingR}
    ${eyes(pose)}
    <path d="M43.5 50 Q50 46.5 56.5 50 Q54 60 50 62 Q46 60 43.5 50 Z" fill="#ffb703" ${S}/>
    ${mouth}${sweat}
    ${pose === 'peek' ? wingL + wingR : ''}
  </svg>`;
}

export function mascot(pose = 'idle', size = '') {
  return `<div class="mascot ${size} ${pose}" aria-hidden="true">${mascotSVG(pose)}</div>`;
}
