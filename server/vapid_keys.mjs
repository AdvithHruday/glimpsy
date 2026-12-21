// Run once at deploy time: node server/vapid_keys.mjs
// Prints the VAPID public key (goes in wrangler.toml) and the private JWK (goes in `wrangler secret put VAPID_PRIVATE_JWK`).
// Also prints a fresh HMAC_KEY. Nothing is written to disk.
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
const b64 = (u) => Buffer.from(u).toString('base64url');
console.log('VAPID_PUBLIC=' + b64(raw));
console.log('VAPID_PRIVATE_JWK=' + JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey)));
console.log('HMAC_KEY=' + b64(crypto.getRandomValues(new Uint8Array(32))));
