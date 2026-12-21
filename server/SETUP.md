# Glimpsy accounts: setup at deploy time

Nothing here has been run. Until `API.base` in `js/config.js` is set, the game hides every account feature and makes no network calls, so the game can ship before the backend exists.

## What it stores
- `users`: random id, HMAC of the Google account ID (the ID itself is never stored), the board name the player picks.
- `progress`: the player's progress, cleaned by `js/core/profile.js` on both phone and server, max 64 KB.
- `daily_scores`: one score per player per day (deleted after 90 days).
- `push_subs`: a browser push address + chosen hour, only if the player tapped "Remind me daily". Not linked to the account.
- `sessions`, `auth_states`, `login_codes`, `rate`: short-lived security rows, stored as hashes. No email, name, photo or IP address anywhere.

## Steps only Boss can do (one time)
1. **Google Cloud console** (any Google account he controls; the Top Gun team account is the natural owner):
   - New project "Glimpsy". OAuth consent screen: External, app name Glimpsy, support email, scope **openid only** (non-sensitive, so no Google review needed). Publish to Production.
   - Credentials > Create OAuth client ID > **Web application**. Authorized redirect URI: `https://<worker-url>/auth/callback`. No JavaScript origins needed.
   - Copy the client ID and client secret.
2. **Cloudflare** (the account that already runs topgun-live): a D1 database and a Worker. On his word, the PC session can run:
   ```
   cd server
   cp wrangler.toml.example wrangler.toml          # fill API_URL, VAPID_PUBLIC, database_id
   npx wrangler d1 create glimpsy                   # gives database_id
   npx wrangler d1 execute glimpsy --remote --file=schema.sql
   node vapid_keys.mjs                              # prints VAPID_PUBLIC, VAPID_PRIVATE_JWK, HMAC_KEY
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put HMAC_KEY
   npx wrangler secret put VAPID_PRIVATE_JWK
   npx wrangler deploy
   ```
   Secrets are pasted into the wrangler prompt (or the Cloudflare dashboard), never into a file or chat.
3. **Game**: set `API.base` in `js/config.js` to the Worker URL and add the same origin to `connect-src` in `index.html`'s CSP. `tools/account_check.mjs` fails if the two differ.

## Tests (no installs, Node 22+)
```
node --test server/test/*.test.mjs tools/account_check.mjs tools/account_e2e.mjs
```
