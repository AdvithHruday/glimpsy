// Score card image for sharing: drawn on a canvas on the phone, never uploaded anywhere.
// The picture is rasterised from a data: URL (allowed by the CSP's img-src), blurred by down- then up-scaling
// (ctx.filter is missing on iOS Safari), and the card is shared as a PNG through the phone's share sheet.
import { APP } from '../config.js';
import { renderScene } from '../engine/scene.js';

const CW = 1080, CH = 1350;
const FONT = 'ui-rounded, "SF Pro Rounded", Nunito, "Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function fitText(ctx, text, maxW, weight, size) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${FONT}`; s -= 4; } while (ctx.measureText(text).width > maxW && s > 20);
  let t = text;
  while (ctx.measureText(t).width > maxW && t.length > 1) t = t.slice(0, -2) + '…';
  return t;
}
function loadSvg(svg) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('picture failed'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', '<svg width="600" height="800" '));
  });
}
/** Heavy blur without ctx.filter: shrink the picture to a few pixels, then scale it back up smoothly. */
function blurred(img, w, h) {
  const steps = [[24, 32], [72, 96], [w, h]];
  let src = img;
  for (const [sw, sh] of steps) {
    const c = document.createElement('canvas'); c.width = sw; c.height = sh;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, sw, sh); src = c;
  }
  return src;
}
const toBlob = (canvas) => new Promise((resolve, reject) => {
  try { canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/png'); } catch (e) { reject(e); }
});

async function draw({ score, total, label, scene, grid }, withPicture) {
  const c = document.createElement('canvas'); c.width = CW; c.height = CH;
  const ctx = c.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, CH);
  bg.addColorStop(0, '#5aa2ff'); bg.addColorStop(1, '#2f7dff');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, CW, CH);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  // header: app name + what was played
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 64px ${FONT}`; ctx.fillText(APP.name, CW / 2, 120);
  const lab = fitText(ctx, label, 760, 800, 46);
  const lw = ctx.measureText(lab).width + 70;
  ctx.fillStyle = '#ffb703'; rrect(ctx, (CW - lw) / 2, 160, lw, 76, 38); ctx.fill();
  ctx.fillStyle = '#23304e'; ctx.fillText(lab, CW / 2, 214);
  // the picture, blurred so nothing is given away
  const pw = 450, ph = 600, px = (CW - pw) / 2, py = 280;
  ctx.save(); rrect(ctx, px, py, pw, ph, 40); ctx.clip();
  ctx.fillStyle = '#cfe6ff'; ctx.fillRect(px, py, pw, ph);
  if (withPicture && scene) ctx.drawImage(blurred(await loadSvg(renderScene(scene)), pw, ph), px, py, pw, ph);
  ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(px, py, pw, ph);
  ctx.restore();
  ctx.lineWidth = 12; ctx.strokeStyle = '#ffffff'; rrect(ctx, px, py, pw, ph, 40); ctx.stroke();
  // score badge over the picture
  const sw = 400, sh = 190, sx = (CW - sw) / 2, sy = py + ph - sh / 2;
  ctx.fillStyle = '#ffffff'; rrect(ctx, sx, sy, sw, sh, 95); ctx.fill();
  ctx.fillStyle = '#23304e'; ctx.font = `900 130px ${FONT}`;
  const big = String(score), small = `/${total}`;
  const bw = ctx.measureText(big).width; ctx.font = `800 70px ${FONT}`; const smw = ctx.measureText(small).width;
  const x0 = CW / 2 - (bw + smw) / 2;
  ctx.textAlign = 'left';
  ctx.font = `900 130px ${FONT}`; ctx.fillText(big, x0, sy + 142);
  ctx.font = `800 70px ${FONT}`; ctx.fillStyle = '#5d6886'; ctx.fillText(small, x0 + bw, sy + 142);
  ctx.textAlign = 'center';
  // Daily: the green and white squares
  let y = sy + sh + 40;
  if (grid) {
    const cells = Array.from(grid).filter((ch) => ch === '🟩' || ch === '⬜' || ch === '🟥' || ch === '⬛');
    const cs = 64, gap = 14, gw = cells.length * cs + (cells.length - 1) * gap;
    cells.forEach((ch, i) => {
      ctx.fillStyle = ch === '🟩' ? '#22c55e' : ch === '🟥' ? '#ff6b5e' : '#ffffff';
      rrect(ctx, (CW - gw) / 2 + i * (cs + gap), y, cs, cs, 14); ctx.fill();
    });
    y += cs + 30;
  }
  ctx.fillStyle = '#ffffff'; ctx.font = `900 84px ${FONT}`;
  ctx.fillText('Can you beat me?', CW / 2, y + 110);
  ctx.font = `700 38px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,.85)';
  ctx.fillText(APP.url.replace(/^https?:\/\//, '').replace(/\/$/, ''), CW / 2, CH - 50);
  return toBlob(c);
}

/**
 * Start drawing a card now (e.g. when the results screen opens), so the share tap can call
 * navigator.share straight away and keep the tap's permission. Resolves to a File, or null if this
 * phone can't share images. Never rejects.
 */
export function prepareCard(o) {
  if (typeof navigator === 'undefined' || !navigator.canShare || typeof File === 'undefined') return Promise.resolve(null);
  return (async () => {
    let blob;
    try { blob = await draw(o, true); } catch { blob = await draw(o, false); } // a browser that won't rasterise the picture still gets a card
    const file = new File([blob], 'glimpsy-score.png', { type: 'image/png' });
    return navigator.canShare({ files: [file] }) ? file : null;
  })().catch(() => null);
}

/** Share the card image with the text; returns false if the caller should fall back to the text share. */
export async function shareCard(cardPromise, text) {
  const file = await Promise.resolve(cardPromise).catch(() => null);
  if (!file) return false;
  try { await navigator.share({ files: [file], text }); return true; }
  catch (e) { return !!(e && e.name === 'AbortError'); } // cancelled: done. Any other error: use the text share.
}
