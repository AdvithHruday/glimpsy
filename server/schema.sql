-- Glimpsy accounts (Cloudflare D1). Only what progress, the Daily board and reminders need.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,                 -- random, ours
  sub_hash TEXT NOT NULL UNIQUE,       -- HMAC of the Google account ID; the ID itself is never stored
  callsign TEXT,                       -- name the player picks for the board
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_states (  -- one Google round trip, single use, 10 minutes
  state TEXT PRIMARY KEY,              -- SHA-256 of the state value
  verifier TEXT NOT NULL, nonce TEXT NOT NULL, cc TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_codes (  -- hand-back code to the game tab, single use, 60 seconds
  code TEXT PRIMARY KEY, user_id TEXT NOT NULL, cc TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,              -- SHA-256 of the bearer token
  user_id TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS progress (
  user_id TEXT PRIMARY KEY, blob TEXT NOT NULL, version INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_scores (
  day TEXT NOT NULL, user_id TEXT NOT NULL, score INTEGER NOT NULL, total INTEGER NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY (day, user_id)
);
CREATE INDEX IF NOT EXISTS daily_rank ON daily_scores(day, score DESC, created);
CREATE TABLE IF NOT EXISTS push_subs (    -- browser push address only; not linked to any account
  endpoint TEXT PRIMARY KEY, hour INTEGER NOT NULL, tz INTEGER NOT NULL, created INTEGER NOT NULL, last_sent TEXT
);
CREATE TABLE IF NOT EXISTS rate (         -- keyed hash of IP + kind, per 10-minute window
  bucket TEXT NOT NULL, win INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (bucket, win)
);
