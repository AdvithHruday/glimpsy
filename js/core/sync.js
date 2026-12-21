// Keeps this phone's progress and the account's copy in step. Local-first: the game never waits on this.
import { P, onSave, replaceProfile } from './store.js';
import { mergeProfiles, strictProfile, profileBytes, MAX_PROFILE_BYTES } from './profile.js';
import { api, signedIn, onAccountChange } from './account.js';

const VER = 'glimpsy.sync.version';
const getVer = () => { try { const n = Number(localStorage.getItem(VER)); return Number.isInteger(n) && n >= 0 ? n : 0; } catch { return 0; } };
const setVer = (n) => { try { localStorage.setItem(VER, String(n)); } catch { /* blocked */ } };

let applying = false, timer = null, running = null;

/** Pull, merge, push. Safe to call any time; concurrent calls share one run. */
export function syncNow() {
  if (!signedIn()) return Promise.resolve(false);
  if (running) return running;
  running = (async () => {
    try {
      const got = await api('GET', '/progress');
      if (got.status !== 200) return false;
      let remote = got.data?.profile ?? null, version = Number(got.data?.version) || 0;
      for (let tries = 0; tries < 3; tries++) {
        const merged = remote ? mergeProfiles(P(), remote) : strictProfile(P());
        if (remote) { applying = true; try { replaceProfile({ ...merged, evalInProgress: P().evalInProgress }); } finally { applying = false; } }
        const body = strictProfile(P());
        if (profileBytes(body) > MAX_PROFILE_BYTES) return false;
        const put = await api('PUT', '/progress', { version, profile: body });
        if (put.status === 200) { setVer(put.data.version); return true; }
        if (put.status !== 409) return false;
        remote = put.data?.profile ?? null; version = Number(put.data?.version) || 0; // someone else saved first: merge again
      }
      return false;
    } finally { running = null; }
  })();
  return running;
}

/** Upload a few seconds after the last change (a run saves several times; one upload is enough). */
export function startSync() {
  onSave(() => {
    if (applying || !signedIn()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { syncNow(); }, 4000);
  });
  onAccountChange(() => { if (signedIn()) syncNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && signedIn()) syncNow(); });
  if (signedIn()) syncNow();
}
export const syncedVersion = getVer;
