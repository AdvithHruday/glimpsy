// Optional extras, offered only once a player has something worth keeping:
// Google sign-in (streak + progress survive a new phone), today's Daily board, install + daily reminder.
// Nothing here ever blocks play, and every offer has "Not now".
import { P, liveStreak, today } from '../core/store.js';
import { accountsOn, signedIn, accountName, startSignIn, finishSignIn, signOut, deleteAccount, saveName, api } from '../core/account.js';
import { startSync, syncNow } from '../core/sync.js';
import { modal, on, esc, $, ICON } from './dom.js';
import { toast, later } from '../core/fx.js';

const OFFER = 'glimpsy.offer.signin.v1';   // last time we offered sign-in (ms)
const INSTALL = 'glimpsy.offer.install.v1';
const INTENT = 'glimpsy.intent.v1';        // sessionStorage: what to open after coming back from Google
const DAY = 86400000;
const get = (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } };
const set = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* blocked */ } };
let offeredThisVisit = false;

/* ---------------- install prompt ---------------- */
let deferredInstall = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
  window.addEventListener('appinstalled', () => { deferredInstall = null; });
}
const standalone = () => (typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const daysPlayed = () => Object.keys(P().activity).length;

/* ---------------- daily reminder (web push, empty message; the app shows a fixed line) ---------------- */
export const pushSupported = () => accountsOn() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && (!isIOS() || standalone());
async function currentSub() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; } }
export async function remindersOn() { return pushSupported() && Notification.permission === 'granted' && !!(await currentSub()); }
const keyBytes = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); const b = atob(t + '='.repeat((4 - (t.length % 4)) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };

/** Only ever called from the player's own tap on "Remind me daily". */
export async function enableReminders() {
  if (!pushSupported()) return false;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('No problem, no reminders.'); return false; }
  const k = await api('GET', '/push/key', undefined, { auth: false });
  if (k.status !== 200 || !/^[A-Za-z0-9_-]{80,100}$/.test(k.data?.key || '')) { toast('Could not turn reminders on. Try again later.'); return false; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.data.key) });
    const r = await api('POST', '/push', { endpoint: sub.endpoint, hour: 18, tz: -new Date().getTimezoneOffset() }, { auth: false });
    if (r.status !== 200) { await sub.unsubscribe(); throw new Error('push'); }
    toast('🔔 We will remind you at 6 pm.');
    return true;
  } catch { toast('Could not turn reminders on. Try again later.'); return false; }
}
export async function disableReminders() {
  const sub = await currentSub();
  if (sub) { await api('DELETE', '/push', { endpoint: sub.endpoint }, { auth: false }); await sub.unsubscribe().catch(() => {}); }
  toast('Reminders off.');
}

/* ---------------- sign-in offer ---------------- */
/** The one sheet that asks. `reason`: 'streak' | 'board' | 'settings'. */
export function signInSheet(reason) {
  if (!accountsOn() || signedIn()) return;
  const head = reason === 'board' ? 'Post to today’s board' : reason === 'streak' ? `Keep your ${liveStreak()}-day streak safe` : 'Keep your progress safe';
  const line = reason === 'board'
    ? 'Sign in with Google so your score shows under your name, and your streak and stars stay with you on any phone.'
    : 'Sign in with Google so your streak and stars come back if you clear your browser or get a new phone.';
  const mm = modal(`<h2 class="center">${esc(head)}</h2>
    <p class="center mt8">${esc(line)}</p>
    <p class="note center mt8">Optional. We keep only your progress and the name you pick. No email, no contacts.</p>
    <div class="col mt16"><button class="btn" data-act="yes">Keep my progress</button><button class="btn ghost" data-act="no">Not now</button></div>`);
  on(mm.el, {
    yes: () => { if (reason === 'board') sessionIntent('board'); startSignIn(); },
    no: () => { set(OFFER, Date.now()); mm.close(); },
  });
}
const sessionIntent = (v) => { try { if (v) sessionStorage.setItem(INTENT, v); else return sessionStorage.getItem(INTENT); } catch { return null; } return null; };

/** After a finished run, at most one calm offer per visit: sign-in at a 3-day streak, else install from day 2. */
export function offerAfterRun(delay = 2600) {
  if (offeredThisVisit || !accountsOn()) return;
  const now = Date.now();
  if (!signedIn() && liveStreak() >= 3 && now - get(OFFER) > 7 * DAY) { offeredThisVisit = true; later(() => { if (!document.querySelector('.modal-back')) signInSheet('streak'); }, delay); return; }
  if (!standalone() && daysPlayed() >= 2 && now - get(INSTALL) > 14 * DAY && (deferredInstall || isIOS())) { offeredThisVisit = true; later(() => { if (!document.querySelector('.modal-back')) installSheet(); }, delay); }
}

function installSheet() {
  const ios = !deferredInstall && isIOS();
  const mm = modal(`<h2 class="center">Put Glimpsy on your home screen</h2>
    <p class="center mt8">${ios ? 'Tap <b>Share</b>, then <b>Add to Home Screen</b>. Then you can turn on a daily reminder for the new picture.' : 'Opens like an app, works offline, and can remind you when the new Daily picture is out.'}</p>
    <div class="col mt16">${ios ? '<button class="btn" data-act="no">Got it</button>' : '<button class="btn" data-act="yes">Install</button><button class="btn ghost" data-act="no">Not now</button>'}</div>`);
  on(mm.el, {
    yes: async () => {
      mm.close();
      const ev = deferredInstall; deferredInstall = null;
      if (!ev) return;
      ev.prompt();
      const r = await ev.userChoice.catch(() => null);
      if (r?.outcome === 'accepted') later(reminderSheet, 1200); else set(INSTALL, Date.now());
    },
    no: () => { set(INSTALL, Date.now()); mm.close(); },
  });
}

function reminderSheet() {
  if (!pushSupported()) return;
  const mm = modal(`<h2 class="center">Daily reminder?</h2><p class="center mt8">One note at 6 pm when the new Daily picture is ready. Turn it off any time in Me.</p>
    <div class="col mt16"><button class="btn" data-act="yes">🔔 Remind me daily</button><button class="btn ghost" data-act="no">Not now</button></div>`);
  on(mm.el, { yes: () => { mm.close(); enableReminders(); }, no: () => mm.close() });
}

/* ---------------- Daily board ---------------- */
/** Button html for Daily result screens (empty when accounts are off). */
export const boardButton = () => (accountsOn() ? `<button class="btn ghost mt8" data-act="board">🏆 Today’s board</button>` : '');

export async function openBoard(rec) {
  if (!accountsOn()) return;
  if (!signedIn()) return signInSheet('board');
  if (!accountName()) { const ok = await askName(); if (!ok) return; }
  const day = today();
  if (rec?.done && !rec.interrupted) {
    const r = await api('POST', '/daily', { day, score: rec.score, total: rec.total || 6 });
    if (r.status === 0) { toast('No connection. Try again in a bit.'); return; }
  }
  const top = await api('GET', `/daily/top?day=${encodeURIComponent(day)}`, undefined, { auth: false });
  if (top.status !== 200 || !Array.isArray(top.data?.top)) { toast('Could not load the board. Try again in a bit.'); return; }
  const me = accountName();
  const rows = top.data.top.slice(0, 50).map((t, i) => {
    const name = String(t?.name ?? '').slice(0, 16), score = Number(t?.score) | 0, total = Number(t?.total) | 0;
    return `<div class="toggle${name === me ? ' gold' : ''}"><span>${i + 1}. ${esc(name)}</span><b>${score}/${total}</b></div>`;
  }).join('');
  const mm = modal(`<h2 class="center">Today’s board</h2><p class="note center mt8">Everyone gets the same picture. One try each.</p>
    <div class="card mt12" style="padding:4px 14px;max-height:50vh;overflow:auto">${rows || '<p class="note center" style="padding:12px">Be the first today.</p>'}</div>
    <button class="btn mt16" data-act="no">Close</button>`);
  on(mm.el, { no: () => mm.close() });
}

function askName() {
  return new Promise((resolve) => {
    const mm = modal(`<h2 class="center">Name on the board</h2><p class="note center mt8">3 to 16 letters or numbers. Everyone can see it.</p>
      <input class="text-input mt16" id="bn" maxlength="16" autocomplete="nickname"><button class="btn mt16" data-act="ok">${ICON.check} Save</button>`,
    { onClose: () => resolve(false) });
    $('#bn', mm.el).value = P().callsign || ''; // set as a property: never parsed as HTML
    on(mm.el, { ok: async () => {
      const v = await saveName($('#bn', mm.el).value);
      if (!v) { toast('Try another name.'); return; }
      mm.el.parentElement.remove(); resolve(true);
    } });
  });
}

/* ---------------- settings rows (Me screen) ---------------- */
export function accountSettingsHtml() {
  if (!accountsOn()) return '';
  const rows = signedIn()
    ? `<div class="toggle"><span>Signed in${accountName() ? ` as <b>${esc(accountName())}</b>` : ' with Google'}</span><button class="btn ghost small" data-act="signout">Sign out</button></div>
       <div class="toggle"><span>Delete my account</span><button class="btn ghost small" data-act="delacct">Delete</button></div>`
    : '<div class="toggle"><span>Save progress with Google</span><button class="btn ghost small" data-act="signin">Sign in</button></div>';
  const rem = pushSupported() ? '<div class="toggle"><span>Daily reminder</span><button class="btn ghost small" data-act="reminder" id="remb">…</button></div>' : '';
  return `<div class="section-title"><h3>Account</h3></div><div class="card" style="padding:4px 14px">${rows}${rem}</div>`;
}

/** Wire the rows above. `rerender` redraws the Me screen. */
export function accountSettingsHandlers(root, rerender) {
  const b = $('#remb', root);
  if (b) remindersOn().then((onNow) => { b.textContent = onNow ? 'Turn off' : 'Turn on'; b.dataset.on = onNow ? '1' : ''; });
  return {
    signin: () => signInSheet('settings'),
    signout: async () => { await signOut(); toast('Signed out. Your progress stays on this phone.'); rerender(); },
    delacct: () => {
      const mm = modal(`<h2 class="center">Delete your account?</h2><p class="center mt8">This deletes your saved progress, name and board scores from our server. Your progress on this phone stays.</p>
        <div class="col mt16"><button class="btn" data-act="no">Keep my account</button><button class="btn red" data-act="yes">Delete account</button></div>`);
      on(mm.el, { no: () => mm.close(), yes: async () => { const ok = await deleteAccount(); mm.close(); toast(ok ? 'Account deleted.' : 'Could not delete right now. Try again.'); rerender(); } });
    },
    reminder: async (btn) => { if (btn.dataset.on) await disableReminders(); else await enableReminders(); rerender(); },
  };
}

/* ---------------- boot ---------------- */
/** Call once at start. Finishes a Google round trip if we just came back from one, then starts syncing. */
export async function initAccounts() {
  if (!accountsOn()) return null;
  const done = await finishSignIn();
  startSync();
  if (done?.ok) {
    await syncNow();
    toast('✅ Progress saved to your account');
    const intent = sessionIntent();
    try { sessionStorage.removeItem(INTENT); } catch { /* blocked */ }
    if (intent === 'board') later(() => openBoard(P().daily[today()]), 800);
  } else if (done && !done.ok) toast('Sign-in did not finish. Your progress is still here.');
  return done;
}
