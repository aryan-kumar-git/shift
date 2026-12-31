// OneDrive sync: progress events live in one file in SHIFT's private app folder (OneDrive > Apps > SHIFT).
// Sign-in uses Microsoft's redirect flow (works in home-screen apps on iPhone and iPad). No secrets are involved:
// the app id in config.js is a public identifier.
//
// Rules (from the 30 Dec 2026 review):
// - Download through the file's pre-authenticated download link. Graph's /content address answers with a redirect
//   that browsers refuse to follow when a sign-in header is attached (Microsoft Graph docs, driveitem-get-content).
// - Upload with If-Match on the version just read, so two devices syncing at once never overwrite each other:
//   a 412 means "someone else saved first", so read, merge and try again.
// - Never jump to the Microsoft sign-in page on its own. When the sign-in expires, sync pauses and says so;
//   the page changes only when you tap "Sign in".
import { SYNC } from './config.js';
import * as S from './store.js';

const ITEM = 'https://graph.microsoft.com/v1.0/me/drive/special/approot:/shift-progress.json';
const SCOPES = ['Files.ReadWrite.AppFolder'];
let pca = null, account = null, ready = null, busy = false, paused = false;

export function init() {
  if (!SYNC.appId || !window.msal) return Promise.resolve();
  if (ready) return ready;
  pca = new window.msal.PublicClientApplication({
    auth: { clientId: SYNC.appId, authority: 'https://login.microsoftonline.com/consumers', redirectUri: location.origin + location.pathname },
    cache: { cacheLocation: 'localStorage' }
  });
  ready = pca.initialize().then(() => pca.handleRedirectPromise()).then(r => {
    account = (r && r.account) || pca.getAllAccounts()[0] || null;
    if (account) { pca.setActiveAccount(account); paused = false; }
  }).catch(e => console.warn('sign-in', e));
  return ready;
}

export function status() {
  if (!SYNC.appId) return { configured: false, text: 'Not connected yet. Until it is, your progress stays on this device, so save a backup file now and then.' };
  if (!account) return { configured: true, signedIn: false, text: 'Sign in once on each device. Your progress then syncs on its own.' };
  if (paused) return { configured: true, signedIn: false, paused: true, text: 'Sync is paused because Microsoft asks you to sign in again. Your progress is safe on this device.' };
  const last = localStorage.getItem('shift.lastSync');
  return { configured: true, signedIn: true, text: `Signed in as ${account.username}. ${last ? 'Last synced ' + new Date(Number(last)).toLocaleString('en-IN') + '.' : ''}` };
}
// sign-in always starts from a tap, and comes back to the screen you were on
export function signIn() { return init().then(() => pca.loginRedirect({ scopes: SCOPES, redirectStartPage: location.href })); }
export function signOut() { return pca && pca.logoutRedirect({ account }); }

/** A token without any page change, or null (sync pauses until you tap Sign in). */
async function token() {
  try { const r = await pca.acquireTokenSilent({ scopes: SCOPES, account }); paused = false; return r.accessToken; }
  catch { paused = true; return null; }
}

async function readRemote(auth) {
  const meta = await fetch(ITEM, { headers: auth });
  if (meta.status === 404) return { events: [], eTag: null };
  if (!meta.ok) throw new Error(`OneDrive said ${meta.status}`);
  const m = await meta.json();
  const url = m['@microsoft.graph.downloadUrl'];
  if (!url) throw new Error('OneDrive gave no download link');
  const file = await fetch(url);                         // pre-authenticated: no sign-in header, no redirect problem
  if (!file.ok) throw new Error(`Download failed (${file.status})`);
  const d = await file.json();
  return { events: d && d.app === 'shift' && Array.isArray(d.events) ? d.events : [], eTag: m.eTag };
}

async function writeRemote(auth, eTag) {
  const body = JSON.stringify({ app: 'shift', v: 1, events: S.allEvents() });
  // first upload: fail rather than replace if another device created the file a moment ago
  const url = `${ITEM}:/content${eTag ? '' : '?@microsoft.graph.conflictBehavior=fail'}`;
  const headers = { ...auth, 'Content-Type': 'application/json', ...(eTag ? { 'If-Match': eTag } : {}) };
  return fetch(url, { method: 'PUT', headers, body });
}

/** Download the shared file, merge (union of events), upload the result. */
export async function syncNow() {
  await init(); if (!account) return { ok: false, error: 'Sign in first' };
  if (busy) return { ok: false, error: 'Already syncing' };
  busy = true;
  try {
    const t = await token(); if (!t) return { ok: false, paused: true, error: 'Sync paused. Sign in again in Garage.' };
    const auth = { Authorization: `Bearer ${t}` };
    let added = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await readRemote(auth);
      added += S.merge(remote.events);
      const up = await writeRemote(auth, remote.eTag);
      if (up.ok) { localStorage.setItem('shift.lastSync', String(Date.now())); return { ok: true, added }; }
      if (up.status !== 412 && up.status !== 409) throw new Error(`Upload failed (${up.status})`);
      // another device saved in between: read its version, merge, try again
    }
    throw new Error('OneDrive kept changing during sync. It will try again later.');
  } catch (e) { return { ok: false, error: e.message }; }
  finally { busy = false; }
}

/** Quiet background sync after you finish something; never blocks the screen and never changes the page.
 *  Waits for a quiet moment, so a lesson uploads once at the end rather than after every answer. */
let timer = null;
/** Going to the background: send anything waiting now (iPhone may suspend the app before the timer fires). */
export function flush() { if (timer) { clearTimeout(timer); timer = null; syncNow(); } }
export function soon() { if (!SYNC.appId || !account || paused) return; clearTimeout(timer); timer = setTimeout(() => syncNow(), 15000); }
