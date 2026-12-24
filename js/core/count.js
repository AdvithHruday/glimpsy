// Counts, not people. When someone opens Glimpsy, starts a round, finishes one or sends a challenge, this adds 1
// to a daily total, together with the post or app the visit came from (from the link: ?p=<post>.<app>).
// No name, no ID, no cookie, nothing about the phone. Each thing counts once per visit. If the counter is down,
// blocked or slow, the game never notices.
import { COUNT } from '../config.js';

const SRC = { ig: 'instagram', yt: 'youtube', fb: 'facebook', th: 'threads', it: 'itch', wa: 'whatsapp', qr: 'qr', fr: 'friend' };
const POST = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const OFF = 'glimpsy.count'; // only written when a player asks not to be counted

/** A post code safe to use, or null. */
export const cleanPost = (v) => { const s = String(v ?? '').toLowerCase(); return POST.test(s) ? s : null; };

/** The app a visit came from, as one word, from the page that linked here. The address itself is dropped. */
function fromPage(ref) {
  let h = '';
  try { h = new URL(ref).hostname; } catch { return 'direct'; }
  if (h === location.hostname) return 'direct';
  if (/barcelona|(^|\.)threads\.(com|net)$/.test(h)) return 'threads';
  for (const [word, re] of [['instagram', /(^|\.)instagram(\.|$)/], ['facebook', /(^|\.)(facebook|fb)(\.|$)/], ['youtube', /(^|\.)youtu(be)?(\.|$)/],
    ['itch', /(^|\.)itch\.(io|zone)$/], ['whatsapp', /(^|\.)whatsapp(\.|$)/]]) if (re.test(h)) return word;
  return 'other';
}

/** Which post and app this address names. Reads our short links and the older utm_ ones. */
export function readVisit(search, ref = '') {
  const q = new URLSearchParams(search);
  const [post, app] = (q.get('p') || '').toLowerCase().split('.');
  const utm = (q.get('utm_source') || '').toLowerCase();
  return {
    post: cleanPost(post) || cleanPost(q.get('utm_content')) || (q.get('utm_medium') === 'bio' ? 'bio' : '-'),
    src: (Object.hasOwn(SRC, app || '') && SRC[app]) || Object.values(SRC).find((s) => s === utm) || fromPage(ref),
  };
}

let visit = { post: '-', src: 'direct' };
const done = new Set();

export const countOff = () => { try { return localStorage.getItem(OFF) === 'off'; } catch { return false; } };
export function setCountOff(off) { try { if (off) localStorage.setItem(OFF, 'off'); else localStorage.removeItem(OFF); } catch { /* storage blocked */ } }
/** Counting happens only on the live site, for people, and never when the browser or the player says no. */
const allowed = () => !!COUNT.url && location.origin === COUNT.site && !navigator.webdriver && !navigator.globalPrivacyControl
  && navigator.doNotTrack !== '1' && !countOff();

/** Add 1 for this visit. what: open | play | finish | share */
export function count(what) {
  if (done.has(what) || !allowed()) return;
  done.add(what);
  try {
    fetch(COUNT.url, { method: 'POST', body: JSON.stringify({ a: COUNT.app, k: what, p: visit.post, s: visit.src }),
      headers: { 'Content-Type': 'text/plain' }, credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true }).catch(() => {});
  } catch { /* counting is never worth an error */ }
}

/** The post that started this visit, passed on in challenge links so friends' plays count for that post. */
export const visitPost = () => (visit.post === '-' ? null : visit.post);

/** Call once at start. `challenge` is the decoded friend link, if there is one. */
export function startVisit(challenge) {
  const q = new URLSearchParams(location.search);
  if (q.has('count')) setCountOff(q.get('count') === 'off');
  visit = challenge ? { post: cleanPost(challenge.via) || '-', src: 'friend' } : readVisit(location.search, document.referrer);
  // Take our code out of the address bar, so a reload, bookmark or copied address isn't counted as another tap.
  if (location.search) { try { history.replaceState(history.state, '', location.pathname + location.hash); } catch { /* harmless */ } }
  const how = performance.getEntriesByType?.('navigation')?.[0]?.type;
  if (how !== 'reload' && how !== 'back_forward') count('open');
}
