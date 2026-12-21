// End to end in Node: the game's own account + sync code against the real Worker (SQLite stand-in for D1,
// fake Google). Proves the promise to players: sign in, clear the browser, sign in again, streak and stars are back.
// Run: node --test tools/account_e2e.mjs   (Node 22+, no installs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from '../server/test/d1shim.mjs';
import { handle, b64url, sha256 } from '../server/worker.js';

const GAME = 'https://advithhruday.github.io';
const API_BASE = 'https://glimpsy-api.example.workers.dev';
const CLIENT_ID = 'cid.apps.googleusercontent.com';

// ---- a pretend browser tab ----
const store = new Map(), session = new Map();
const mkStorage = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() });
globalThis.localStorage = mkStorage(store);
globalThis.sessionStorage = mkStorage(session);
let assigned = null;
globalThis.location = { protocol: 'https:', hostname: 'advithhruday.github.io', pathname: '/glimpsy/', search: '', hash: '', assign: (u) => { assigned = u; } };
globalThis.history = { replaceState: () => { location.hash = ''; } };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };

// ---- the API + Google, in process ----
const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1', alg: 'RS256' };
const env = { DB: makeD1(), GAME_ORIGIN: GAME, GAME_URL: `${GAME}/glimpsy/`, API_URL: API_BASE, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 's', HMAC_KEY: b64url(crypto.getRandomValues(new Uint8Array(32))) };
const google = { challenge: null, nonce: null, sub: 'player-1' };
const googleFetch = async (url, init) => {
  if (url.endsWith('/certs')) return new Response(JSON.stringify({ keys: [jwk] }));
  const f = new URLSearchParams(init.body);
  if (await sha256(f.get('code_verifier')) !== google.challenge) return new Response('{}', { status: 400 });
  const t = Math.floor(Date.now() / 1000);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const h = enc({ alg: 'RS256', kid: 'k1' }), p = enc({ iss: 'accounts.google.com', aud: CLIENT_ID, sub: google.sub, iat: t, exp: t + 600, nonce: google.nonce });
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`)));
  return new Response(JSON.stringify({ id_token: `${h}.${p}.${sig}` }));
};
const server = (req) => handle(req, env, { fetch: googleFetch });
let requests = [];
// what the browser does for the game's fetch(): adds Origin, never cookies
globalThis.fetch = async (url, init = {}) => {
  requests.push({ url: String(url), init });
  assert.equal(init.credentials, 'omit'); assert.equal(init.referrerPolicy, 'no-referrer');
  const req = new Request(url, { method: init.method, body: init.body, headers: { ...init.headers, Origin: GAME } });
  return server(req);
};

const { API } = await import('../js/config.js');
API.base = API_BASE;
const S = await import('../js/core/store.js');
const A = await import('../js/core/account.js');
const Y = await import('../js/core/sync.js');

/** Tap "Keep my progress", go through Google, land back on the game. */
async function signInFlow() {
  assigned = null;
  await A.startSignIn();
  assert.ok(assigned?.startsWith(`${API_BASE}/auth/start?cc=`), assigned);
  const start = await server(new Request(assigned));
  const g = new URL(start.headers.get('Location'));
  assert.equal(g.searchParams.get('scope'), 'openid');
  google.challenge = g.searchParams.get('code_challenge'); google.nonce = g.searchParams.get('nonce');
  const cb = await server(new Request(`${API_BASE}/auth/callback?state=${g.searchParams.get('state')}&code=c`));
  const back = new URL(cb.headers.get('Location'));
  assert.equal(back.origin + back.pathname, `${GAME}/glimpsy/`);
  location.hash = back.hash;
  const r = await A.finishSignIn();
  assert.equal(location.hash, '', 'code is wiped from the address');
  return r;
}

const playDays = (n) => {
  S.update((p) => {
    p.xp = 4321; p.missions['w1-1'] = { stars: 3, best: 6, plays: 2 }; p.missions['w1-2'] = { stars: 2, best: 5, plays: 1 };
    p.streak = { count: n, best: n, last: S.today(), freezes: 1, frozenDays: [] };
    p.daily[S.today()] = { done: true, score: 5, total: 6, grid: '🟩🟩🟩🟩🟩⬜' };
  });
};

test('no account: no network at all', async () => {
  requests = [];
  playDays(3);
  assert.equal(A.signedIn(), false);
  assert.equal(await Y.syncNow(), false);
  assert.equal(requests.length, 0);
});

test('sign in -> progress uploaded; clear browser -> sign in again -> streak and stars come back', async () => {
  const r = await signInFlow();
  assert.equal(r.ok, true);
  assert.equal(A.signedIn(), true);
  assert.equal(await Y.syncNow(), true);
  const row = env.DB._db.prepare('SELECT blob, version FROM progress').get();
  assert.equal(JSON.parse(row.blob).streak.count, 3);
  // the player clears site data / gets a new phone
  store.clear(); session.clear(); S.resetAll(); A.forget();
  assert.equal(S.P().xp, 0);
  assert.equal(A.signedIn(), false);
  const again = await signInFlow();
  assert.equal(again.ok, true);
  assert.equal(await Y.syncNow(), true);
  assert.equal(S.P().xp, 4321);
  assert.equal(S.P().streak.count, 3);
  assert.deepEqual(S.P().missions['w1-1'], { stars: 3, best: 6, plays: 2 });
  assert.equal(S.P().daily[S.today()].score, 5);
  assert.equal(env.DB._db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1, 'same Google account, same player');
});

test('two phones: a save from the other phone in between is merged, not overwritten', async () => {
  const tok = localStorage.getItem('glimpsy.session.v1');
  const cur = await (await server(new Request(`${API_BASE}/progress`, { headers: { Origin: GAME, Authorization: `Bearer ${tok}` } }))).json();
  const other = { ...cur.profile, missions: { ...cur.profile.missions, 'w2-1': { stars: 3, best: 6, plays: 1 } }, xp: 9000 };
  const put = await server(new Request(`${API_BASE}/progress`, { method: 'PUT', headers: { Origin: GAME, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ version: cur.version, profile: other }) }));
  assert.equal(put.status, 200);
  S.update((p) => { p.missions['w1-3'] = { stars: 1, best: 3, plays: 1 }; });
  assert.equal(await Y.syncNow(), true);
  assert.equal(S.P().xp, 9000);
  assert.ok(S.P().missions['w2-1'] && S.P().missions['w1-3'] && S.P().missions['w1-1']);
  const saved = JSON.parse(env.DB._db.prepare('SELECT blob FROM progress').get().blob);
  assert.ok(saved.missions['w2-1'] && saved.missions['w1-3']);
});

test('a code handed to a tab that did not start sign-in is refused', async () => {
  A.forget();
  await A.startSignIn();
  session.clear(); // e.g. an attacker's link opened in the victim's other tab
  const start = await server(new Request(assigned));
  const g = new URL(start.headers.get('Location'));
  google.challenge = g.searchParams.get('code_challenge'); google.nonce = g.searchParams.get('nonce');
  const cb = await server(new Request(`${API_BASE}/auth/callback?state=${g.searchParams.get('state')}&code=c`));
  location.hash = new URL(cb.headers.get('Location')).hash;
  const r = await A.finishSignIn();
  assert.equal(r.ok, false);
  assert.equal(A.signedIn(), false);
});

test('expired session signs out quietly; progress stays on the phone', async () => {
  await signInFlow();
  env.DB._db.prepare('UPDATE sessions SET expires = 0').run();
  const xp = S.P().xp;
  assert.equal(await Y.syncNow(), false);
  assert.equal(A.signedIn(), false);
  assert.equal(S.P().xp, xp);
});

test('delete account from the game removes it on the server', async () => {
  await signInFlow();
  assert.equal(await A.saveName('Sharp Koala'), 'Sharp Koala');
  assert.equal(await A.deleteAccount(), true);
  assert.equal(A.signedIn(), false);
  for (const t of ['users', 'progress', 'sessions']) assert.equal(env.DB._db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
  assert.ok(S.P().xp > 0, 'this phone keeps its progress');
});

test('UI modules load and wire up (imports resolve, settings rows render escaped)', async () => {
  globalThis.window = { addEventListener() {} };
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test', platform: 'Linux', maxTouchPoints: 0, standalone: false }, configurable: true });
  globalThis.matchMedia = () => ({ matches: false });
  for (const m of ['../js/ui/hq.js', '../js/ui/modes.js', '../js/ui/rewards.js']) await import(m);
  const U = await import('../js/ui/account.js');
  A.forget();
  assert.match(U.accountSettingsHtml(), /Save progress with Google/);
  await signInFlow();
  await A.saveName('Bright Lynx');
  localStorage.setItem('glimpsy.name.v1', '<img src=x onerror=alert(1)>'); // even a tampered local copy prints as text
  const html = U.accountSettingsHtml();
  assert.match(html, /Signed in as <b>&lt;img src=x onerror=alert\(1\)&gt;<\/b>/);
  assert.match(html, /Delete my account/);
  assert.match(U.boardButton(), /Today’s board/);
  const { API } = await import('../js/config.js');
  const saved = API.base; API.base = '';
  assert.equal(U.accountSettingsHtml(), ''); assert.equal(U.boardButton(), '');
  API.base = saved;
});
