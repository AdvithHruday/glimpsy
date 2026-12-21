// Worker tests: node --test server/test/   (no installs: Node 22+ built-ins only)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './d1shim.mjs';
import { verifyIdToken, handle, sendDue, sweep, b64url, sha256, randomToken, resetJwksCache, resetVapidKey, pushEndpointOk, localHour, cleanCallsign, LIMITS } from '../worker.js';

const GAME_ORIGIN = 'https://advithhruday.github.io';
const API = 'https://glimpsy-api.example.workers.dev';
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const T0 = Date.UTC(2026, 11, 21, 12, 0, 0);

async function rsa() {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { kp, jwk };
}
const GOOD = await rsa(), EVIL = await rsa();
const KID = 'kid-1';

async function signJwt(claims, { key = GOOD.kp.privateKey, kid = KID, alg = 'RS256' } = {}) {
  const h = b64url(new TextEncoder().encode(JSON.stringify({ alg, kid, typ: 'JWT' })));
  const p = b64url(new TextEncoder().encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

async function setup(opts = {}) {
  resetJwksCache(); resetVapidKey();
  const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const env = {
    DB: makeD1(), GAME_ORIGIN, GAME_URL: `${GAME_ORIGIN}/glimpsy/`, API_URL: API, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'secret',
    HMAC_KEY: b64url(crypto.getRandomValues(new Uint8Array(32))), VAPID_SUBJECT: `${GAME_ORIGIN}/glimpsy/`,
    VAPID_PUBLIC: b64url(new Uint8Array(await crypto.subtle.exportKey('raw', vapid.publicKey))),
    VAPID_PRIVATE_JWK: JSON.stringify(await crypto.subtle.exportKey('jwk', vapid.privateKey)),
  };
  const world = { now: T0, google: { sub: 'google-sub-123', claims: {}, signOpts: {}, challenge: null, nonce: null }, calls: [], pushStatus: 201 };
  const fetchFake = async (url, init = {}) => {
    world.calls.push({ url: String(url), init });
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return new Response(JSON.stringify({ keys: [{ ...GOOD.jwk, kid: KID, alg: 'RS256', use: 'sig' }] }), { headers: { 'Cache-Control': 'public, max-age=3600' } });
    if (url === 'https://oauth2.googleapis.com/token') {
      const f = new URLSearchParams(init.body);
      // PKCE: Google would refuse a verifier that doesn't match the challenge from /auth/start
      if (await sha256(f.get('code_verifier')) !== world.google.challenge || f.get('code') !== 'google-code') return new Response('{"error":"invalid_grant"}', { status: 400 });
      const t = Math.floor(world.now / 1000);
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, azp: CLIENT_ID, sub: world.google.sub, iat: t, exp: t + 3600, nonce: world.google.nonce, ...world.google.claims };
      return new Response(JSON.stringify({ id_token: await signJwt(claims, world.google.signOpts) }));
    }
    if (String(url).startsWith('https://fcm.googleapis.com/')) return new Response(null, { status: world.pushStatus });
    return new Response('nope', { status: 599 });
  };
  const deps = { fetch: fetchFake, now: () => world.now };
  const call = (method, path, { body, token, origin = GAME_ORIGIN, headers = {}, ip = '1.2.3.4' } = {}) => handle(new Request(API + path, {
    method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    headers: { ...(origin ? { Origin: origin } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'CF-Connecting-IP': ip, ...headers },
  }), env, deps);
  /** Run the whole Google round trip the way a browser tab would. */
  async function signIn({ sub, tamper } = {}) {
    if (sub) world.google.sub = sub;
    const verifier = randomToken();
    const start = await call('GET', `/auth/start?cc=${await sha256(verifier)}`, { origin: null });
    assert.equal(start.status, 302);
    const g = new URL(start.headers.get('Location'));
    world.google.challenge = g.searchParams.get('code_challenge');
    world.google.nonce = g.searchParams.get('nonce');
    const cb = await call('GET', `/auth/callback?state=${encodeURIComponent(tamper?.state || g.searchParams.get('state'))}&code=google-code`, { origin: null });
    const loc = new URL(cb.headers.get('Location'));
    const m = /^#auth=([A-Za-z0-9_-]{43})$/.exec(loc.hash);
    if (!m) return { error: loc.hash, google: g };
    const red = await call('POST', '/auth/redeem', { body: { code: m[1], verifier: tamper?.verifier || verifier } });
    return { res: red, body: await red.json(), code: m[1], verifier, google: g };
  }
  return { env, world, call, signIn, deps };
}

test('sign-in round trip: openid only, PKCE, nonce, no Google ID stored', async () => {
  const t = await setup();
  const r = await t.signIn();
  assert.equal(r.res.status, 200);
  assert.match(r.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(r.google.origin + r.google.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(r.google.searchParams.get('scope'), 'openid');
  assert.equal(r.google.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(r.google.searchParams.get('redirect_uri'), `${API}/auth/callback`);
  const dump = JSON.stringify(t.env.DB._db.prepare('SELECT * FROM users').all()) + JSON.stringify(t.env.DB._db.prepare('SELECT * FROM sessions').all());
  assert.ok(!dump.includes('google-sub-123'), 'raw Google ID must never be stored');
  assert.ok(!dump.includes(r.body.token), 'session token stored only as a hash');
  // same Google account signs in again -> same user
  const r2 = await t.signIn();
  assert.equal(t.env.DB._db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  assert.notEqual(r2.body.token, r.body.token);
});

test('sign-in refuses: replayed state, replayed code, wrong verifier (login CSRF), bad cc', async () => {
  const t = await setup();
  const ok = await t.signIn();
  // replay the state from that finished round trip
  const replay = await t.call('GET', `/auth/callback?state=${ok.google.searchParams.get('state')}&code=google-code`, { origin: null });
  assert.match(replay.headers.get('Location'), /#auth_error=1$/);
  // replay the one-time code
  const again = await t.call('POST', '/auth/redeem', { body: { code: ok.code, verifier: ok.verifier } });
  assert.equal(again.status, 401);
  // a code handed to a tab that didn't start the sign-in (attacker's link in the victim's browser)
  const csrf = await t.signIn({ tamper: { verifier: randomToken() } });
  assert.equal(csrf.res.status, 401);
  // made-up state
  const fake = await t.signIn({ tamper: { state: randomToken() } });
  assert.match(fake.error, /auth_error/);
  assert.equal((await t.call('GET', '/auth/start?cc=short', { origin: null })).status, 400);
});

test('sign-in refuses expired state and expired hand-back code', async () => {
  const t = await setup();
  const verifier = randomToken();
  const start = await t.call('GET', `/auth/start?cc=${await sha256(verifier)}`, { origin: null });
  const g = new URL(start.headers.get('Location'));
  t.world.google.challenge = g.searchParams.get('code_challenge'); t.world.google.nonce = g.searchParams.get('nonce');
  t.world.now += LIMITS.stateTtl + 1;
  const cb = await t.call('GET', `/auth/callback?state=${g.searchParams.get('state')}&code=google-code`, { origin: null });
  assert.match(cb.headers.get('Location'), /#auth_error=1$/);
  // code expiry
  const t2 = await setup();
  const v2 = randomToken();
  const s2 = new URL((await t2.call('GET', `/auth/start?cc=${await sha256(v2)}`, { origin: null })).headers.get('Location'));
  t2.world.google.challenge = s2.searchParams.get('code_challenge'); t2.world.google.nonce = s2.searchParams.get('nonce');
  const cb2 = new URL((await t2.call('GET', `/auth/callback?state=${s2.searchParams.get('state')}&code=google-code`, { origin: null })).headers.get('Location'));
  t2.world.now += LIMITS.codeTtl + 1;
  const red = await t2.call('POST', '/auth/redeem', { body: { code: cb2.hash.slice(6), verifier: v2 } });
  assert.equal(red.status, 401);
});

for (const [name, mut] of [
  ['forged signature', (w) => { w.google.signOpts = { key: EVIL.kp.privateKey }; }],
  ['unknown key id', (w) => { w.google.signOpts = { kid: 'other' }; }],
  ['wrong audience', (w) => { w.google.claims = { aud: 'someone-else', azp: 'someone-else' }; }],
  ['wrong issuer', (w) => { w.google.claims = { iss: 'https://evil.example' }; }],
  ['expired token', (w) => { const t = Math.floor(w.now / 1000); w.google.claims = { iat: t - 7200, exp: t - 3600 }; }],
  ['issued in the future', (w) => { const t = Math.floor(w.now / 1000); w.google.claims = { iat: t + 3600, exp: t + 7200 }; }],
  ['wrong nonce', (w) => { w.google.claims = { nonce: 'replayed' }; }],
  ['alg none', (w) => { w.google.signOpts = { alg: 'none' }; }],
]) {
  test(`ID token check refuses: ${name}`, async () => {
    const t = await setup();
    mut(t.world);
    const r = await t.signIn();
    assert.match(r.error || '', /auth_error/, name);
    assert.equal(t.env.DB._db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  });
}

test('API only answers the game origin; preflight; security headers', async () => {
  const t = await setup();
  assert.equal((await t.call('GET', '/daily/top?day=2026-12-21', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await t.call('GET', '/daily/top?day=2026-12-21', { origin: null })).status, 403);
  const pre = await t.call('OPTIONS', '/progress');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Origin'), GAME_ORIGIN);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const r = await t.call('GET', '/daily/top?day=2026-12-21');
  for (const [h, v] of [['X-Content-Type-Options', 'nosniff'], ['Cache-Control', 'no-store'], ['Access-Control-Allow-Origin', GAME_ORIGIN]]) assert.equal(r.headers.get(h), v);
  assert.match(r.headers.get('Content-Security-Policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get('Access-Control-Allow-Credentials'), null);
});

test('session: needed for private routes, sign-out revokes, expiry ends it', async () => {
  const t = await setup();
  assert.equal((await t.call('GET', '/progress')).status, 401);
  assert.equal((await t.call('GET', '/progress', { token: randomToken() })).status, 401);
  assert.equal((await t.call('GET', '/progress', { headers: { Authorization: 'Bearer x' } })).status, 401);
  const { body } = await t.signIn();
  assert.equal((await t.call('GET', '/progress', { token: body.token })).status, 200);
  assert.equal((await t.call('POST', '/auth/signout', { token: body.token, body: {} })).status, 200);
  assert.equal((await t.call('GET', '/progress', { token: body.token })).status, 401);
  const b2 = (await t.signIn()).body;
  t.world.now += LIMITS.sessionTtl + 1;
  assert.equal((await t.call('GET', '/me', { token: b2.token })).status, 401);
});

test('progress: sanitised, size-capped, version-checked', async () => {
  const t = await setup();
  const { body: { token } } = await t.signIn();
  const g = await (await t.call('GET', '/progress', { token })).json();
  assert.deepEqual(g, { profile: null, version: 0 });
  const hostile = { xp: 500, callsign: '<img src=x onerror=alert(1)>', evil: 'x'.repeat(1000), streak: { count: '<b>', best: 9, last: '2026-12-20' },
    daily: { '2026-12-20': { done: true, score: 5, total: 6, grid: '<script>🟩' }, 'not-a-day': { score: 1 } }, missions: { '__proto__': { stars: 3 }, 'w1-1': { stars: 9 } } };
  const put = await t.call('PUT', '/progress', { token, body: { version: 0, profile: hostile } });
  assert.equal(put.status, 200);
  const back = await (await t.call('GET', '/progress', { token })).json();
  assert.equal(back.version, 1);
  const s = JSON.stringify(back.profile);
  assert.ok(!s.includes('<') && !s.includes('evil') && !s.includes('not-a-day'), s);
  assert.equal(back.profile.streak.count, 0);
  assert.equal(back.profile.missions['w1-1'].stars, 3);
  assert.equal(Object.getPrototypeOf(back.profile.missions), Object.prototype);
  // stale version -> 409 with the current copy, so the phone can merge and retry
  const stale = await t.call('PUT', '/progress', { token, body: { version: 0, profile: { xp: 1 } } });
  assert.equal(stale.status, 409);
  const sb = await stale.json();
  assert.equal(sb.version, 1); assert.equal(sb.profile.xp, 500);
  // too big
  const big = await t.call('PUT', '/progress', { token, body: JSON.stringify({ version: 1, profile: { seen: Array(5000).fill('x'.repeat(70)), activity: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10), 5])), daily: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10), { done: true, score: 5, total: 6, grid: '🟩'.repeat(60) }])) } }) });
  assert.equal(big.status, 413);
  // wrong content type
  assert.equal((await t.call('PUT', '/progress', { token, body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await t.call('PUT', '/progress', { token, body: '[1,2]' })).status, 400);
});

test('name: validated, blocked words refused, rendered as plain data', async () => {
  assert.equal(cleanCallsign('Sharp Koala'), 'Sharp Koala');
  assert.equal(cleanCallsign('<b>x</b>yz'), 'bxbyz');
  assert.equal(cleanCallsign('ab'), null);
  assert.equal(cleanCallsign('a'.repeat(17)), null);
  assert.equal(cleanCallsign('Glimpsy Official'), null);
  assert.equal(cleanCallsign('f u c k'), null);
  const t = await setup();
  const { body: { token } } = await t.signIn();
  assert.equal((await t.call('PUT', '/me', { token, body: { callsign: '<script>' } })).status, 200); // becomes "script"
  assert.equal((await (await t.call('GET', '/me', { token })).json()).callsign, 'script');
  assert.equal((await t.call('PUT', '/me', { token, body: { callsign: '!!' } })).status, 400);
});

test('Daily board: name needed, one post per day, ranges, top list shows only name + score', async () => {
  const t = await setup();
  const a = (await t.signIn({ sub: 'a' })).body.token, b = (await t.signIn({ sub: 'b' })).body.token;
  const day = '2026-12-21';
  assert.equal((await t.call('POST', '/daily', { token: a, body: { day, score: 5, total: 6 } })).status, 400); // no name yet
  await t.call('PUT', '/me', { token: a, body: { callsign: 'Quick Fox' } });
  await t.call('PUT', '/me', { token: b, body: { callsign: 'Happy Hawk' } });
  assert.deepEqual(await (await t.call('POST', '/daily', { token: a, body: { day, score: 5, total: 6 } })).json(), { posted: true });
  assert.deepEqual(await (await t.call('POST', '/daily', { token: a, body: { day, score: 6, total: 6 } })).json(), { posted: false }); // first post locks
  await t.call('POST', '/daily', { token: b, body: { day, score: 6, total: 6 } });
  for (const bad of [{ day, score: 7, total: 6 }, { day, score: -1, total: 6 }, { day, score: 1, total: 11 }, { day, score: 1.5, total: 6 }, { day: '2026-12-25', score: 1, total: 6 }, { day: '2026-12-19', score: 1, total: 6 }, { day: 'x', score: 1, total: 6 }])
    assert.equal((await t.call('POST', '/daily', { token: a, body: bad })).status, 400, JSON.stringify(bad));
  for (const ok of ['2026-12-20', '2026-12-22']) assert.equal((await t.call('POST', '/daily', { token: a, body: { day: ok, score: 1, total: 6 } })).status, 200, ok);
  const top = await (await t.call('GET', `/daily/top?day=${day}`)).json();
  assert.deepEqual(top.top, [{ name: 'Happy Hawk', score: 6, total: 6 }, { name: 'Quick Fox', score: 5, total: 6 }]);
});

test('delete my account wipes every row of that player and nothing else', async () => {
  const t = await setup();
  const a = (await t.signIn({ sub: 'a' })).body.token, b = (await t.signIn({ sub: 'b' })).body.token;
  await t.call('PUT', '/me', { token: a, body: { callsign: 'Quick Fox' } });
  await t.call('PUT', '/progress', { token: a, body: { version: 0, profile: { xp: 9 } } });
  await t.call('POST', '/daily', { token: a, body: { day: '2026-12-21', score: 3, total: 6 } });
  await t.call('PUT', '/progress', { token: b, body: { version: 0, profile: { xp: 1 } } });
  assert.equal((await t.call('DELETE', '/me', { token: a })).status, 200);
  const db = t.env.DB._db;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
  for (const tb of ['progress', 'daily_scores', 'sessions']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${tb} WHERE user_id NOT IN (SELECT id FROM users)`).get().n, 0, tb);
  assert.equal((await t.call('GET', '/me', { token: a })).status, 401);
  assert.equal((await t.call('GET', '/me', { token: b })).status, 200);
});

test('rate limit per IP', async () => {
  const t = await setup();
  let last;
  for (let i = 0; i <= LIMITS.rate.read; i++) last = await t.call('GET', '/daily/top?day=2026-12-21', { ip: '9.9.9.9' });
  assert.equal(last.status, 429);
  assert.equal((await t.call('GET', '/daily/top?day=2026-12-21', { ip: '8.8.8.8' })).status, 200);
  const dump = JSON.stringify(t.env.DB._db.prepare('SELECT * FROM rate').all());
  assert.ok(!dump.includes('9.9.9.9'), 'IP addresses are never stored');
  t.world.now += 30 * 60 * 1000;
  await sweep(t.env, t.world.now);
  assert.equal(t.env.DB._db.prepare('SELECT COUNT(*) AS n FROM rate').get().n, 0);
});

test('push: only real push services, sends once a day at the chosen local hour, VAPID ES256, drops dead subscriptions', async () => {
  assert.ok(pushEndpointOk('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(pushEndpointOk('https://web.push.apple.com/QGz'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://169.254.169.254/', 'x'.repeat(2000)]) assert.ok(!pushEndpointOk(bad), bad);
  assert.equal(localHour(Date.UTC(2026, 0, 1, 12, 30), 330), 18); // IST
  assert.equal(localHour(Date.UTC(2026, 0, 1, 2, 0), -300), 21);
  const t = await setup();
  const ep = 'https://fcm.googleapis.com/fcm/send/device1';
  assert.equal((await t.call('POST', '/push', { body: { endpoint: 'https://evil.example/x', hour: 18, tz: 330 } })).status, 400);
  assert.equal((await t.call('POST', '/push', { body: { endpoint: ep, hour: 25, tz: 330 } })).status, 400);
  assert.equal((await t.call('POST', '/push', { body: { endpoint: ep, hour: 18, tz: 330 } })).status, 200);
  t.world.now = Date.UTC(2026, 11, 21, 11, 0); // 16:30 IST: not yet
  assert.equal(await sendDue(t.env, t.deps), 0);
  t.world.now = Date.UTC(2026, 11, 21, 12, 40); // 18:10 IST
  assert.equal(await sendDue(t.env, t.deps), 1);
  const call = t.world.calls.filter((c) => c.url === ep).pop();
  assert.equal(call.init.body, undefined, 'empty push: nothing about the player travels');
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(call.init.headers.Authorization);
  assert.ok(m);
  const head = JSON.parse(Buffer.from(m[1], 'base64url')); const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.deepEqual(head, { typ: 'JWT', alg: 'ES256' });
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > t.world.now / 1000 && claims.exp <= t.world.now / 1000 + 24 * 3600);
  const pub = await crypto.subtle.importKey('raw', Buffer.from(m[4], 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(m[3], 'base64url'), new TextEncoder().encode(`${m[1]}.${m[2]}`)));
  t.world.now += 20 * 60 * 1000; // same hour, same day: no second push
  assert.equal(await sendDue(t.env, t.deps), 0);
  t.world.now = Date.UTC(2026, 11, 22, 12, 40); t.world.pushStatus = 410; // phone unsubscribed
  await sendDue(t.env, t.deps);
  assert.equal(t.env.DB._db.prepare('SELECT COUNT(*) AS n FROM push_subs').get().n, 0);
});

test('unknown routes 404, broken JSON 400, server errors leak nothing', async () => {
  const t = await setup();
  assert.equal((await t.call('GET', '/nope')).status, 401); // signed-out callers learn nothing about routes
  const { body: { token } } = await t.signIn();
  assert.equal((await t.call('GET', '/nope', { token })).status, 404);
  assert.equal((await t.call('PUT', '/me', { token, body: '{bad' })).status, 400);
});

test('ID token check gives the specific reason (so the refusals above fail for the right cause)', async () => {
  const t = await setup();
  const now = T0, s = Math.floor(now / 1000);
  const base = { iss: 'accounts.google.com', aud: CLIENT_ID, sub: 'x', iat: s, exp: s + 3600, nonce: 'n' };
  const check = async (claims, opts) => { try { await verifyIdToken(await signJwt(claims, opts), { clientId: CLIENT_ID, nonce: 'n', now, deps: t.deps }); return 'ok'; } catch (e) { return e.code; } };
  assert.equal(await check(base), 'ok');
  assert.equal(await check(base, { key: EVIL.kp.privateKey }), 'bad_signature');
  assert.equal(await check(base, { kid: 'zz' }), 'unknown_key');
  assert.equal(await check(base, { alg: 'HS256' }), 'bad_alg');
  assert.equal(await check({ ...base, aud: 'other' }), 'bad_aud');
  assert.equal(await check({ ...base, aud: [CLIENT_ID, 'other'], azp: 'other' }), 'bad_aud');
  assert.equal(await check({ ...base, iss: 'evil' }), 'bad_iss');
  assert.equal(await check({ ...base, exp: s - 120 }), 'expired');
  assert.equal(await check({ ...base, iat: s + 600 }), 'bad_iat');
  assert.equal(await check({ ...base, nonce: 'm' }), 'bad_nonce');
  assert.equal(await check({ ...base, sub: '../x' }), 'bad_sub');
  assert.equal(await check({ ...base, sub: undefined }), 'bad_sub');
});
