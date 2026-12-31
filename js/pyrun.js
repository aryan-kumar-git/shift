// Python in the browser: one long-lived Pyodide worker (js/py.worker.js), started on first use.
// No SharedArrayBuffer (GitHub Pages cannot send COOP/COEP), so a time limit stops the worker and the next run starts a new one.
export const PY_CACHE = 'shift-pyodide-314.0.8';
const FILES = [
  ['pyodide.mjs', 17758], ['pyodide.asm.mjs', 1250259], ['pyodide.asm.wasm', 9597892], ['python_stdlib.zip', 2545550], ['pyodide-lock.json', 119077],
  ['numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl', 2960568], ['pandas-3.0.2-cp314-cp314-pyemscripten_2026_0_wasm32.whl', 4177749],
  ['python_dateutil-2.9.0.post0-py2.py3-none-any.whl', 229892], ['pytz-2026.1.post1-py2.py3-none-any.whl', 510489], ['six-1.17.0-py2.py3-none-any.whl', 11050]
];
export const PY_BYTES = FILES.reduce((a, f) => a + f[1], 0);
export const mb = n => (n / 1e6).toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + ' MB';
export const TIME_LIMIT = 10000;

let worker = null, booted = null, seq = 0, onProgress = null, loadedOnce = false;
const jobs = new Map();

function start() {
  worker = new Worker(new URL('./py.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'progress') { onProgress?.(m.got, PY_BYTES); return; }
    const done = jobs.get(m.id); if (done) { jobs.delete(m.id); done(m); }
  };
  worker.onerror = e => { e.preventDefault?.(); const msg = e.message || 'Python stopped while starting.'; stop(); booted = Promise.resolve({ ok: false, error: msg }); };
  booted = call({ type: 'boot', files: FILES.map(f => f[0]) });
}

function call(msg, ms) {
  const id = ++seq;
  return new Promise(res => {
    jobs.set(id, res); worker.postMessage({ ...msg, id });
    if (ms) setTimeout(() => { if (jobs.delete(id)) { stop(); res({ ok: false, timeout: true }); } }, ms);
  });
}

/** Stop Python now (time limit or restart). The next run starts a fresh worker from the cached files. */
export function stop() {
  worker?.terminate(); worker = null; booted = null;
  for (const done of jobs.values()) done({ ok: false, error: 'Python was stopped.' });
  jobs.clear();
}

/** True once Python has started on this page, so a restart after the time limit never asks to download again. */
export const running = () => !!worker || loadedOnce;

/** True when every Python file is already saved on this device, so no download prompt is needed. */
export async function saved() {
  try { const c = await caches.open(PY_CACHE); for (const [f] of FILES) if (!(await c.match(new URL(`../vendor/pyodide/${f}`, import.meta.url).href))) return false; return true; }
  catch { return false; }
}

export async function load(progress) {
  onProgress = progress || null;
  if (!worker) start();
  const r = await booted;
  if (!r.ok) { stop(); throw new Error(r.error); }
  loadedOnce = true;
}

/** Run learner code, then the check in the same namespace. Resolves { ok, passed?, out, error?, timeout? }. */
export async function run(code, check, progress, ms = TIME_LIMIT) {
  await load(progress);
  return call({ type: 'run', code, check: check || '' }, ms);
}
