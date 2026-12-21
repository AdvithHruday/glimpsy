// Optional Google account. The game never loads Google code: sign-in is a plain page visit to our API,
// which sends the player to Google and back. Only the API's own session token is kept on this phone.
import { API } from '../config.js';

const TOKEN = 'glimpsy.session.v1';
const NAME = 'glimpsy.name.v1';
const PENDING = 'glimpsy.signin.v1';   // sessionStorage: secret that proves this tab started the sign-in
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
};
const listeners = new Set();
const changed = () => { for (const fn of listeners) { try { fn(); } catch { /* ignore */ } } };
export const onAccountChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Accounts exist only once an API is configured, and only on https (or a local dev server for tests). */
export function accountsOn() {
  if (!API.base || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(API.base)) return false;
  return typeof location !== 'undefined' && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname));
}
export function token() { const t = ls.get(TOKEN); return t && TOKEN_RE.test(t) ? t : null; }
export const signedIn = () => accountsOn() && !!token();
export const accountName = () => (signedIn() ? ls.get(NAME) : null);

function b64url(u) { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function sha256(s) { return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))); }

/** Talk to the API. Never sends cookies or a referrer; gives up after 10 s. Returns { status, data }. */
export async function api(method, path, body, { auth = true } = {}) {
  if (!accountsOn()) return { status: 0, data: null };
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) { const t = token(); if (!t) return { status: 401, data: null }; headers.Authorization = `Bearer ${t}`; }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(API.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: ctl.signal });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    if (r.status === 401 && auth) forget();
    return { status: r.status, data };
  } catch { return { status: 0, data: null }; } finally { clearTimeout(timer); }
}

/** Leave for Google (via our API). Progress is already saved on this phone, so nothing is lost on the way. */
export async function startSignIn() {
  if (!accountsOn()) return;
  const secret = b64url(crypto.getRandomValues(new Uint8Array(32)));
  try { sessionStorage.setItem(PENDING, secret); } catch { return; }
  location.assign(`${API.base}/auth/start?cc=${await sha256(secret)}`);
}

/**
 * On boot: if we just came back from Google, swap the one-time code for a session.
 * Returns null (nothing to do), { ok: true, callsign } or { ok: false }.
 */
export async function finishSignIn() {
  if (typeof location === 'undefined') return null;
  const m = /^#auth=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  const failed = location.hash === '#auth_error=1';
  if (!m && !failed) return null;
  history.replaceState(null, '', location.pathname + location.search); // the code never stays in the address bar or history
  let secret = null;
  try { secret = sessionStorage.getItem(PENDING); sessionStorage.removeItem(PENDING); } catch { /* blocked */ }
  if (failed || !secret || !TOKEN_RE.test(secret) || !accountsOn()) return { ok: false };
  const r = await api('POST', '/auth/redeem', { code: m[1], verifier: secret }, { auth: false });
  if (r.status !== 200 || !TOKEN_RE.test(r.data?.token || '')) return { ok: false };
  ls.set(TOKEN, r.data.token);
  setName(r.data.callsign);
  changed();
  return { ok: true, callsign: accountName() };
}

function setName(v) { if (typeof v === 'string' && v) ls.set(NAME, v.slice(0, 16)); else ls.del(NAME); }
/** Forget the session on this phone only (progress stays here). */
export function forget() { const had = !!ls.get(TOKEN); ls.del(TOKEN); ls.del(NAME); ls.del('glimpsy.sync.version'); if (had) changed(); }

export async function signOut() { await api('POST', '/auth/signout', {}); forget(); }
/** Deletes the account and everything stored with it on the server. This phone keeps its own progress. */
export async function deleteAccount() {
  const r = await api('DELETE', '/me');
  if (r.status === 200) { forget(); return true; }
  return false;
}
/** Board name, checked again by the server. Returns the saved name or null. */
export async function saveName(name) {
  const r = await api('PUT', '/me', { callsign: String(name || '') });
  if (r.status !== 200) return null;
  setName(r.data?.callsign); changed();
  return accountName();
}
