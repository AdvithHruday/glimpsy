// Single place for name, version and tuning constants.
export const APP = {
  name: 'Glimpsy',
  short: 'Glimpsy',
  tagline: 'You get 10 seconds.',
  studio: 'TOP GUN PRODUCTIONS',
  version: '2.2.0',
  url: 'https://advithhruday.github.io/glimpsy/',
};

// Test hooks for tools/e2e.mjs — only ever active on a local dev server, never on the live site.
const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const QA_FAST = LOCAL && /[?&]qa=fast/.test(location.search);
export const QA = LOCAL && /[?&]qa=/.test(location.search);

export const TUNING = {
  glimpseMs: QA_FAST ? 1200 : 10000,          // fixed viewing time for evaluation + daily (fairness)
  evalCooldownDays: 30,      // official evaluation once a month
  dailyEpoch: '2026-12-01',  // Daily #1
  flickerOnMs: 240,          // Rensink flicker paradigm timings
  flickerBlankMs: 80,
  flickerMaxMs: 30000,
};

// Optional accounts (Google sign-in, synced progress, Daily board, reminders). Empty base = all account
// features stay hidden and the game makes no network calls at all. Set at deploy time, together with the
// same origin in index.html's CSP connect-src (tools/account_check.mjs checks they match).
export const API = { base: '' };
