// Glimpsy accounts API: optional Google sign-in, synced progress, today's Daily board, daily reminder pushes.
// Cloudflare Worker + D1. Stores the least it can: a keyed hash of the Google account ID (never the ID, email,
// name or photo), the player's chosen name, their progress, their Daily score and, if they asked, a push address.
import { strictProfile, profileBytes, MAX_PROFILE_BYTES } from '../js/core/profile.js';

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISS = new Set(['accounts.google.com', 'https://accounts.google.com']);

const MIN = 60 * 1000, DAY_MS = 24 * 60 * MIN;
export const LIMITS = {
  stateTtl: 10 * MIN, codeTtl: 60 * 1000, sessionTtl: 60 * DAY_MS,
  bodyBytes: 80 * 1024, boardSize: 50, maxPushSubs: 50000, pushBatch: 500,
  // requests per IP per 10-minute window, by kind
  rate: { auth: 30, write: 120, read: 300, push: 10 },
};
// Push services that browsers hand out. A push address on any other host is refused (no SSRF through the cron).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
const NAME_BLOCK = /(fuck|shit|bitch|cunt|nigg|fag|rape|porn|sex|dick|pussy|slut|whore|nazi|hitler|admin|glimpsy|topgun|moderator|official)/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------------- small helpers ---------------- */
const enc = new TextEncoder();
export function b64url(bytes) {
  let s = ''; const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(s) {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); const pad = t.length % 4 ? '='.repeat(4 - (t.length % 4)) : '';
  const bin = atob(t + pad); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256(s) { return b64url(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function hmac(keyB64, msg) {
  const key = await crypto.subtle.importKey('raw', unb64url(keyB64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const utcDay = (t) => new Date(t).toISOString().slice(0, 10);
export function cleanCallsign(v) {
  const s = String(v ?? '').normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim();
  if (s.length < 3 || s.length > 16 || NAME_BLOCK.test(s.replace(/[\s_-]/g, ''))) return null;
  return s;
}

class HttpError extends Error { constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; } }

function headers(env, extra = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000',
    'Cross-Origin-Resource-Policy': 'same-site',
    'Access-Control-Allow-Origin': env.GAME_ORIGIN,
    'Vary': 'Origin',
    ...extra,
  };
}
const json = (env, body, status = 200) => new Response(JSON.stringify(body), { status, headers: headers(env) });
const redirect = (env, url) => new Response(null, { status: 302, headers: { ...headers(env), Location: url } });

async function readJson(req) {
  const ct = req.headers.get('Content-Type') || '';
  if (!/^application\/json\b/i.test(ct)) throw new HttpError(415, 'json_only');
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > LIMITS.bodyBytes) throw new HttpError(413, 'too_big');
  const text = await req.text();
  if (enc.encode(text).length > LIMITS.bodyBytes) throw new HttpError(413, 'too_big');
  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, 'bad_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_json');
  return body;
}

/* ---------------- rate limit (keyed hash of the IP, never the IP itself) ---------------- */
async function limit(env, req, kind, now) {
  const ip = req.headers.get('CF-Connecting-IP') || 'none';
  const bucket = await hmac(env.HMAC_KEY, `ip:${ip}:${kind}`);
  const win = Math.floor(now / (10 * MIN));
  await env.DB.prepare('INSERT INTO rate (bucket, win, n) VALUES (?1, ?2, 1) ON CONFLICT(bucket, win) DO UPDATE SET n = n + 1').bind(bucket, win).run();
  const row = await env.DB.prepare('SELECT n FROM rate WHERE bucket = ?1 AND win = ?2').bind(bucket, win).first();
  if ((row?.n || 0) > LIMITS.rate[kind]) throw new HttpError(429, 'slow_down');
}

/* ---------------- Google ID token check ---------------- */
let jwksCache = { at: 0, ttl: 0, keys: [] };
export function resetJwksCache() { jwksCache = { at: 0, ttl: 0, keys: [] }; }
async function googleKeys(deps, now) {
  if (jwksCache.keys.length && now - jwksCache.at < jwksCache.ttl) return jwksCache.keys;
  const r = await deps.fetch(GOOGLE_JWKS);
  if (!r.ok) throw new HttpError(502, 'google_keys');
  const m = /max-age=(\d+)/.exec(r.headers.get('Cache-Control') || '');
  const body = await r.json();
  jwksCache = { at: now, ttl: Math.min(Number(m?.[1] || 3600), 86400) * 1000, keys: Array.isArray(body?.keys) ? body.keys : [] };
  return jwksCache.keys;
}
/** Full check of a Google ID token: RS256 signature by a current Google key, issuer, audience, time, nonce. Returns the subject. */
export async function verifyIdToken(idToken, { clientId, nonce, now, deps }) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'bad_token');
  let header, claims;
  try { header = JSON.parse(new TextDecoder().decode(unb64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1]))); } catch { throw new HttpError(401, 'bad_token'); }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string') throw new HttpError(401, 'bad_alg');
  const jwk = (await googleKeys(deps, now)).find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) throw new HttpError(401, 'unknown_key');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new HttpError(401, 'bad_signature');
  const t = Math.floor(now / 1000);
  if (!GOOGLE_ISS.has(claims.iss)) throw new HttpError(401, 'bad_iss');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(clientId) || (aud.length > 1 && claims.azp !== clientId)) throw new HttpError(401, 'bad_aud');
  if (typeof claims.exp !== 'number' || claims.exp < t - 60) throw new HttpError(401, 'expired');
  if (typeof claims.iat !== 'number' || claims.iat > t + 300) throw new HttpError(401, 'bad_iat');
  if (!nonce || claims.nonce !== nonce) throw new HttpError(401, 'bad_nonce');
  if (typeof claims.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(claims.sub)) throw new HttpError(401, 'bad_sub');
  return claims.sub;
}

/* ---------------- auth routes ---------------- */
async function authStart(req, env, now) {
  const url = new URL(req.url);
  // The game sends SHA-256 of a secret it keeps in this tab. Only that tab can finish the sign-in (stops login CSRF).
  const cc = url.searchParams.get('cc') || '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(cc)) throw new HttpError(400, 'bad_request');
  const state = randomToken(), verifier = randomToken(), nonce = randomToken();
  await env.DB.prepare('INSERT INTO auth_states (state, verifier, nonce, cc, expires) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(await sha256(state), verifier, nonce, cc, now + LIMITS.stateTtl).run();
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${env.API_URL}/auth/callback`, response_type: 'code', scope: 'openid',
    state, nonce, code_challenge: await sha256(verifier), code_challenge_method: 'S256', prompt: 'select_account',
  });
  return redirect(env, `${GOOGLE_AUTH}?${q}`);
}

async function authCallback(req, env, now, deps) {
  const url = new URL(req.url);
  const back = (frag) => redirect(env, `${env.GAME_URL}#${frag}`);
  const state = url.searchParams.get('state') || '', code = url.searchParams.get('code') || '';
  if (!state || state.length > 100) return back('auth_error=1');
  const key = await sha256(state);
  const row = await env.DB.prepare('DELETE FROM auth_states WHERE state = ?1 RETURNING verifier, nonce, cc, expires').bind(key).first();
  if (!row || row.expires < now) return back('auth_error=1');
  if (!code || code.length > 2048 || url.searchParams.get('error')) return back('auth_error=1');
  let sub;
  try {
    const r = await deps.fetch(GOOGLE_TOKEN, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${env.API_URL}/auth/callback`, grant_type: 'authorization_code', code_verifier: row.verifier }),
    });
    if (!r.ok) return back('auth_error=1');
    const tok = await r.json();
    sub = await verifyIdToken(tok?.id_token, { clientId: env.GOOGLE_CLIENT_ID, nonce: row.nonce, now, deps });
  } catch { return back('auth_error=1'); }
  const subHash = await hmac(env.HMAC_KEY, `google:${sub}`);
  let user = await env.DB.prepare('SELECT id FROM users WHERE sub_hash = ?1').bind(subHash).first();
  if (!user) {
    user = { id: randomToken(16) };
    await env.DB.prepare('INSERT INTO users (id, sub_hash, callsign, created) VALUES (?1, ?2, NULL, ?3)').bind(user.id, subHash, now).run();
  }
  const once = randomToken();
  await env.DB.prepare('INSERT INTO login_codes (code, user_id, cc, expires) VALUES (?1, ?2, ?3, ?4)').bind(await sha256(once), user.id, row.cc, now + LIMITS.codeTtl).run();
  return back(`auth=${once}`);
}

async function authRedeem(req, env, now) {
  const body = await readJson(req);
  const code = String(body.code || ''), verifier = String(body.verifier || '');
  if (!TOKEN_RE.test(code) || !TOKEN_RE.test(verifier)) throw new HttpError(400, 'bad_request');
  const row = await env.DB.prepare('DELETE FROM login_codes WHERE code = ?1 RETURNING user_id, cc, expires').bind(await sha256(code)).first();
  if (!row || row.expires < now || row.cc !== await sha256(verifier)) throw new HttpError(401, 'bad_code');
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token, user_id, created, expires) VALUES (?1, ?2, ?3, ?4)').bind(await sha256(token), row.user_id, now, now + LIMITS.sessionTtl).run();
  const u = await env.DB.prepare('SELECT callsign FROM users WHERE id = ?1').bind(row.user_id).first();
  return json(env, { token, callsign: u?.callsign ?? null });
}

async function requireUser(req, env, now) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'signed_out');
  const row = await env.DB.prepare('SELECT user_id, expires FROM sessions WHERE token = ?1').bind(await sha256(m[1])).first();
  if (!row || row.expires < now) throw new HttpError(401, 'signed_out');
  return { id: row.user_id, tokenHash: await sha256(m[1]) };
}

/* ---------------- account, progress, board, push ---------------- */
async function deleteUser(env, id) {
  for (const t of ['progress', 'daily_scores', 'sessions', 'login_codes']) await env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?1`).bind(id).run();
  await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(id).run();
}

async function putProgress(req, env, now, user) {
  const body = await readJson(req);
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 0) throw new HttpError(400, 'bad_request');
  const clean = strictProfile(body.profile);
  if (profileBytes(clean) > MAX_PROFILE_BYTES) throw new HttpError(413, 'too_big');
  const cur = await env.DB.prepare('SELECT blob, version FROM progress WHERE user_id = ?1').bind(user.id).first();
  const have = cur ? cur.version : 0;
  if (version !== have) throw new HttpError(409, 'stale', { profile: cur ? JSON.parse(cur.blob) : null, version: have });
  const res = cur
    ? await env.DB.prepare('UPDATE progress SET blob = ?1, version = version + 1, updated = ?2 WHERE user_id = ?3 AND version = ?4').bind(JSON.stringify(clean), now, user.id, have).run()
    : await env.DB.prepare('INSERT OR IGNORE INTO progress (user_id, blob, version, updated) VALUES (?1, ?2, 1, ?3)').bind(user.id, JSON.stringify(clean), now).run();
  if (!res.meta?.changes) throw new HttpError(409, 'stale', { profile: null, version: -1 });
  return json(env, { version: have + 1 });
}

async function postDaily(req, env, now, user) {
  const body = await readJson(req);
  const day = String(body.day || '');
  const total = Number(body.total), score = Number(body.score);
  // Players are in every time zone: their "today" can be yesterday or tomorrow in UTC.
  const ok = [utcDay(now - DAY_MS), utcDay(now), utcDay(now + DAY_MS)];
  if (!DAY_RE.test(day) || !ok.includes(day)) throw new HttpError(400, 'bad_day');
  if (!Number.isInteger(total) || total < 1 || total > 10 || !Number.isInteger(score) || score < 0 || score > total) throw new HttpError(400, 'bad_score');
  const u = await env.DB.prepare('SELECT callsign FROM users WHERE id = ?1').bind(user.id).first();
  if (!u?.callsign) throw new HttpError(400, 'need_name');
  const r = await env.DB.prepare('INSERT OR IGNORE INTO daily_scores (day, user_id, score, total, created) VALUES (?1, ?2, ?3, ?4, ?5)').bind(day, user.id, score, total, now).run();
  return json(env, { posted: !!r.meta?.changes });
}

async function dailyTop(req, env) {
  const day = new URL(req.url).searchParams.get('day') || '';
  if (!DAY_RE.test(day)) throw new HttpError(400, 'bad_day');
  const { results } = await env.DB.prepare(`SELECT u.callsign AS name, d.score, d.total FROM daily_scores d JOIN users u ON u.id = d.user_id
    WHERE d.day = ?1 AND u.callsign IS NOT NULL ORDER BY d.score DESC, d.created ASC LIMIT ?2`).bind(day, LIMITS.boardSize).all();
  return json(env, { day, top: (results || []).map((r) => ({ name: String(r.name), score: r.score, total: r.total })) });
}

export function pushEndpointOk(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let u; try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

async function postPush(req, env, now) {
  const body = await readJson(req);
  const hour = Number(body.hour ?? 18), tz = Number(body.tz ?? 0);
  if (!pushEndpointOk(body.endpoint)) throw new HttpError(400, 'bad_endpoint');
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(tz) || tz < -840 || tz > 840) throw new HttpError(400, 'bad_time');
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs').first();
  if ((n?.n || 0) >= LIMITS.maxPushSubs) throw new HttpError(503, 'full');
  await env.DB.prepare(`INSERT INTO push_subs (endpoint, hour, tz, created, last_sent) VALUES (?1, ?2, ?3, ?4, NULL)
    ON CONFLICT(endpoint) DO UPDATE SET hour = ?2, tz = ?3`).bind(body.endpoint, hour, tz, now).run();
  return json(env, { ok: true });
}

/* ---------------- router ---------------- */
export async function handle(req, env, deps = {}) {
  deps = { fetch: (...a) => fetch(...a), now: () => Date.now(), ...deps };
  const now = deps.now();
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const origin = req.headers.get('Origin');
  try {
    // Top-level navigations (the Google round trip). No CORS: these are pages, not API calls.
    if (req.method === 'GET' && path === '/auth/start') { await limit(env, req, 'auth', now); return await authStart(req, env, now); }
    if (req.method === 'GET' && path === '/auth/callback') { await limit(env, req, 'auth', now); return await authCallback(req, env, now, deps); }

    // Everything else is the game's own API: only the game's origin may call it.
    if (origin !== env.GAME_ORIGIN) throw new HttpError(403, 'origin');
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: headers(env, { 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' }) });
    }
    const write = req.method !== 'GET';
    await limit(env, req, path.startsWith('/push') ? 'push' : path === '/auth/redeem' ? 'auth' : write ? 'write' : 'read', now);

    if (req.method === 'POST' && path === '/auth/redeem') return await authRedeem(req, env, now);
    if (req.method === 'GET' && path === '/daily/top') return await dailyTop(req, env);
    if (req.method === 'GET' && path === '/push/key') return json(env, { key: env.VAPID_PUBLIC });
    if (req.method === 'POST' && path === '/push') return await postPush(req, env, now);
    if (req.method === 'DELETE' && path === '/push') {
      const body = await readJson(req);
      if (typeof body.endpoint === 'string') await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?1').bind(body.endpoint).run();
      return json(env, { ok: true });
    }

    const user = await requireUser(req, env, now);
    if (req.method === 'POST' && path === '/auth/signout') { await env.DB.prepare('DELETE FROM sessions WHERE token = ?1').bind(user.tokenHash).run(); return json(env, { ok: true }); }
    if (req.method === 'GET' && path === '/me') {
      const u = await env.DB.prepare('SELECT callsign FROM users WHERE id = ?1').bind(user.id).first();
      return json(env, { callsign: u?.callsign ?? null });
    }
    if (req.method === 'PUT' && path === '/me') {
      const name = cleanCallsign((await readJson(req)).callsign);
      if (!name) throw new HttpError(400, 'bad_name');
      await env.DB.prepare('UPDATE users SET callsign = ?1 WHERE id = ?2').bind(name, user.id).run();
      return json(env, { callsign: name });
    }
    if (req.method === 'DELETE' && path === '/me') { await deleteUser(env, user.id); return json(env, { deleted: true }); }
    if (req.method === 'GET' && path === '/progress') {
      const cur = await env.DB.prepare('SELECT blob, version FROM progress WHERE user_id = ?1').bind(user.id).first();
      return json(env, { profile: cur ? JSON.parse(cur.blob) : null, version: cur ? cur.version : 0 });
    }
    if (req.method === 'PUT' && path === '/progress') return await putProgress(req, env, now, user);
    if (req.method === 'POST' && path === '/daily') return await postDaily(req, env, now, user);
    throw new HttpError(404, 'not_found');
  } catch (e) {
    if (e instanceof HttpError) return json(env, { error: e.code, ...(e.extra || {}) }, e.status);
    console.error('glimpsy-api', e?.message); // no request data in logs
    return json(env, { error: 'server' }, 500);
  }
}

/* ---------------- daily reminder pushes (cron, hourly) ---------------- */
let vapidKey = null;
async function vapidJwt(env, aud, now) {
  if (!vapidKey) vapidKey = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidKey, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}
export function resetVapidKey() { vapidKey = null; }

/** Local hour (0..23) for someone whose clock is `tz` minutes ahead of UTC. */
export const localHour = (now, tz) => Math.floor(((((Math.floor(now / MIN) + tz) % 1440) + 1440) % 1440) / 60);
const localDay = (now, tz) => utcDay(now + tz * MIN);

/** Send an empty push (the service worker shows a fixed line) to everyone whose chosen hour is now. */
export async function sendDue(env, deps = {}) {
  deps = { fetch: (...a) => fetch(...a), now: () => Date.now(), ...deps };
  const now = deps.now();
  let sent = 0, after = '';
  for (;;) {
    const { results } = await env.DB.prepare('SELECT endpoint, hour, tz, last_sent FROM push_subs WHERE endpoint > ?1 ORDER BY endpoint LIMIT ?2').bind(after, LIMITS.pushBatch).all();
    if (!results?.length) break;
    for (const s of results) {
      after = s.endpoint;
      const today = localDay(now, s.tz);
      if (localHour(now, s.tz) !== s.hour || s.last_sent === today || !pushEndpointOk(s.endpoint)) continue;
      const aud = new URL(s.endpoint).origin;
      let r;
      try {
        r = await deps.fetch(s.endpoint, { method: 'POST', headers: { TTL: '43200', Urgency: 'normal', 'Content-Length': '0', Authorization: `vapid t=${await vapidJwt(env, aud, now)}, k=${env.VAPID_PUBLIC}` } });
      } catch { continue; }
      if (r.status === 404 || r.status === 410) await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?1').bind(s.endpoint).run();
      else if (r.ok) { sent++; await env.DB.prepare('UPDATE push_subs SET last_sent = ?1 WHERE endpoint = ?2').bind(today, s.endpoint).run(); }
    }
    if (results.length < LIMITS.pushBatch) break;
  }
  return sent;
}

/** Housekeeping: expired sign-in states, codes, sessions and old rate windows. */
export async function sweep(env, now) {
  await env.DB.prepare('DELETE FROM auth_states WHERE expires < ?1').bind(now).run();
  await env.DB.prepare('DELETE FROM login_codes WHERE expires < ?1').bind(now).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires < ?1').bind(now).run();
  await env.DB.prepare('DELETE FROM rate WHERE win < ?1').bind(Math.floor(now / (10 * MIN)) - 1).run();
  await env.DB.prepare('DELETE FROM daily_scores WHERE created < ?1').bind(now - 90 * DAY_MS).run();
}

export default {
  fetch: (req, env) => handle(req, env),
  scheduled: (event, env, ctx) => { ctx.waitUntil((async () => { await sweep(env, Date.now()); await sendDue(env); })()); },
};
