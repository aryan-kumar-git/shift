// Python in the browser: one long-lived Pyodide worker (js/py.worker.js), started on first use.
// No SharedArrayBuffer (GitHub Pages cannot send COOP/COEP), so a time limit stops the worker and the next run starts a new one.
// The first run downloads only the core, 13.5 MB. numpy and pandas download the first time code imports them.
export const PY_CACHE = 'shift-pyodide-314.0.8';
const CORE = [['pyodide.mjs', 17758], ['pyodide.asm.mjs', 1250259], ['pyodide.asm.wasm', 9597892], ['python_stdlib.zip', 2545550], ['pyodide-lock.json', 119077]];
const WHEELS = {   // tools/build.py checks these sizes against vendor/pyodide/
  numpy: ['numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl', 2960568],
  pandas: ['pandas-3.0.2-cp314-cp314-pyemscripten_2026_0_wasm32.whl', 4177749],
  'python-dateutil': ['python_dateutil-2.9.0.post0-py2.py3-none-any.whl', 229892],
  pytz: ['pytz-2026.1.post1-py2.py3-none-any.whl', 510489],
  six: ['six-1.17.0-py2.py3-none-any.whl', 11050]
};
// import name -> the packages it needs, dependencies included (from pyodide-lock.json). Any other import is not on this site.
const NEEDS = { numpy: ['numpy'], pandas: ['numpy', 'six', 'python-dateutil', 'pytz', 'pandas'], dateutil: ['six', 'python-dateutil'], pytz: ['pytz'], six: ['six'] };
export const TIME_LIMIT = 10000;
const ACK_MS = 4000;              // the worker answers a run at once; silence this long means it is stuck on earlier code
export const mb = n => (n / 1e6).toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) + ' MB';
export const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
export const TIMEOUT = `The code ran for more than ${TIME_LIMIT / 1000} seconds, so Python was restarted. Look for a loop that never ends, then run it again.`;
const fileUrl = f => new URL(`../vendor/pyodide/${f}`, import.meta.url).href;

let worker = null, booted = null, ready = false, seq = 0, onProgress = null, queue = Promise.resolve();
const jobs = new Map();          // id -> { res, ms, timer }
const have = new Set();          // files this page has already downloaded, so a restart after the time limit never asks again

function start() {
  worker = new Worker(new URL('./py.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === 'progress') { onProgress?.(m.got, m.total, m.what); return; }
    const j = jobs.get(m.id); if (!j) return;
    if (m.type === 'ack') { clearTimeout(j.ack); return; }
    if (m.type === 'started') {    // the clock starts once packages are loaded, so a slow download or import never counts against the code
      if (j.ms) j.timer = setTimeout(() => { if (jobs.delete(m.id)) { stop(); j.res({ timeout: true }); } }, j.ms);
      return;
    }
    jobs.delete(m.id); clearTimeout(j.timer); clearTimeout(j.ack); j.res(m);
  };
  worker.onerror = e => { e.preventDefault?.(); stop(`Python ${ready ? 'stopped unexpectedly' : 'did not start'}. Reload the page, then run it again.`); };
  booted = call({ type: 'boot', core: CORE, wheels: WHEELS, needs: NEEDS });
}

function call(msg, ms) {
  const id = ++seq;
  return new Promise(res => {
    const j = { res, ms }; jobs.set(id, j);
    if (msg.type === 'run') j.ack = setTimeout(() => { if (jobs.delete(id)) { clearTimeout(j.timer); stop(); res({ stuck: true }); } }, ACK_MS);
    worker.postMessage({ ...msg, id });
  });
}

/** Stop Python now (time limit or failure). The next run starts a fresh worker from the saved files. */
export function stop(error = 'Python was stopped. Run the code again.') {
  worker?.terminate(); worker = null; booted = null; ready = false;
  for (const j of jobs.values()) { clearTimeout(j.timer); j.res({ ok: false, error }); }
  jobs.clear();
}

/** True when Python is already running on this page, so a run starts at once. */
export const started = () => ready;

/** A quick read of the import lines, only to size the download question. The worker reads the code properly. */
function importsIn(src) {
  const found = new Set();
  for (const line of String(src).split('\n')) for (const stmt of line.replace(/#.*/, '').split(';')) {
    const m = stmt.match(/^\s*(?:from\s+([\w.]+)\s+import\b|import\s+(.+))/);
    if (m?.[1]) found.add(m[1].split('.')[0]);
    else if (m) for (const part of m[2].split(',')) found.add(part.trim().split(/\s+/)[0].replace(/[()]/g, '').split('.')[0]);
  }
  return found;
}

/** What running this code would download first: null when nothing, else { bytes, core, names }. */
export async function need(code, check = '') {
  const names = [...importsIn(`${code}\n${check}`)].filter(n => NEEDS[n]).sort();
  const files = new Map();
  if (!worker) for (const [f, n] of CORE) files.set(f, n);
  for (const n of names) for (const p of NEEDS[n]) files.set(...WHEELS[p]);
  for (const f of have) files.delete(f);
  try {                          // saved by the service worker on an earlier visit
    const c = files.size && await caches.has(PY_CACHE) && await caches.open(PY_CACHE);
    if (c) for (const f of [...files.keys()]) if (await c.match(fileUrl(f))) files.delete(f);
  } catch { }                    // no Cache Storage here: ask, to be safe
  if (!files.size) return null;
  return {
    bytes: [...files.values()].reduce((a, n) => a + n, 0),
    core: CORE.some(([f]) => files.has(f)),
    names: names.filter(n => NEEDS[n].some(p => files.has(WHEELS[p][0])))
  };
}

export async function load(progress) {
  if (progress) onProgress = progress;
  if (!worker) start();
  const r = await booted;
  if (!r.ok) { stop(); throw new Error(r.error); }
  ready = true; for (const [f] of CORE) have.add(f);
}

const sentence = s => { s = String(s || '').trim(); return !s || /[.!?]$/.test(s) ? s : s + '.'; };

/** A learner-code error as one plain message: what went wrong, on which line, and what to change. */
export function explain(f) {
  const on = f.line ? ` on line ${f.line}` : '';
  const top = String(f.module || '').split('.')[0];
  if (f.type === 'ModuleNotFoundError' && top && !NEEDS[top]) return `This Python has numpy and pandas. Remove the import of ${top}${on}, then run it again.`;
  if (f.type === 'ModuleNotFoundError' && top === f.module) return `Add the line import ${top} to your code, then run it again.`;   // imported in a way the worker could not see, such as __import__
  if (f.input) return `input()${on} is not available here. Set the value in a variable instead, then run it again.`;
  if (f.type === 'SystemExit') return `The code called exit${on}, so Python stopped there. Remove that call, then run it again.`;
  return `${sentence(`${f.type}${on}${f.text ? `: ${f.text}` : ''}`)} ${f.line ? `Fix line ${f.line}` : 'Fix the code'}, then run it again.`;
}
const checkNote = f => sentence(`The check did not pass: ${f.type}${f.text ? `: ${f.text}` : ''}`);

/**
 * Run learner code, then the check in the same namespace. Jobs queue, so Run and Check never overlap.
 * Resolves { ok, passed, out, error?, failed?, timeout? }: error and failed are messages ready to show.
 * Throws an Error with a message ready to show when Python cannot start.
 */
export function run(code, check, progress, ms = TIME_LIMIT) {
  const job = queue.then(async () => {
    onProgress = progress || null;
    await load();
    let r = await call({ type: 'run', code, check: check || '' }, ms);
    if (r.stuck) {               // earlier code kept Python busy: start a fresh Python from the saved files and run this code there
      await load();
      r = await call({ type: 'run', code, check: check || '' }, ms);
      if (r.stuck) return { ok: false, out: '', error: 'Python did not respond. Reload the page, then run the code again.' };
    }
    for (const p of r.pkgs || []) have.add(WHEELS[p][0]);
    if (r.timeout) return { ok: false, timeout: true, out: '', error: TIMEOUT };
    if (r.fault && !r.ok) return { ok: false, out: r.out, error: explain(r.fault) };
    if (r.fault) return { ok: true, passed: false, out: r.out, failed: checkNote(r.fault) };
    if (!r.ok) return { ok: false, out: r.out || '', error: r.error };
    return { ok: true, passed: true, out: r.out };
  });
  queue = job.catch(() => { });
  return job;
}
