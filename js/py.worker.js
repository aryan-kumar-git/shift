// Python worker: loads Pyodide from vendor/pyodide/ on first use, then runs one job at a time.
// Pyodide files are fetched from this site only; the service worker keeps them for offline use.
const BASE = new URL('../vendor/pyodide/', import.meta.url).href;
const ROOT = new URL('../', import.meta.url).href;
let py = null, dbBytes = null;

const lastLine = err => String((err && err.message) || err).trim().split('\n').filter(Boolean).pop() || 'Python stopped with an error.';

async function boot(files) {
  let got = 0, last = 0;
  for (const f of files) {            // download once with real byte counts, so the progress line is honest
    const r = await fetch(BASE + f);
    if (!r.ok) throw new Error(`Python file ${f} did not download (HTTP ${r.status}).`);
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      got += value.length;
      if (got - last > 200000) { last = got; self.postMessage({ type: 'progress', got }); }
    }
  }
  self.postMessage({ type: 'progress', got });
  const { loadPyodide } = await import(BASE + 'pyodide.mjs');
  py = await loadPyodide({ indexURL: BASE });
  const db = await fetch(ROOT + 'content/db/pitstop.db');
  if (!db.ok) throw new Error(`The practice database did not load (HTTP ${db.status}).`);
  dbBytes = new Uint8Array(await db.arrayBuffer());
}

async function run(code, check) {
  const out = [];
  py.setStdout({ batched: s => out.push(s) });
  py.setStderr({ batched: s => out.push(s) });
  py.FS.writeFile('pitstop.db', dbBytes);            // a fresh copy each run, so one run's changes never leak into the next
  const ns = py.globals.get('dict')();
  try {
    await py.loadPackagesFromImports(code + '\n' + (check || ''), { messageCallback: () => {}, errorCallback: () => {} });
    try { await py.runPythonAsync(code, { globals: ns }); }
    catch (err) { return { ok: false, out: out.join('\n'), error: lastLine(err) }; }
    if (check) {
      try { await py.runPythonAsync(check, { globals: ns }); }
      catch (err) { return { ok: true, passed: false, out: out.join('\n'), error: lastLine(err) }; }
    }
    return { ok: true, passed: true, out: out.join('\n') };
  } finally { ns.destroy(); }
}

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === 'boot') { if (!py) await boot(m.files); self.postMessage({ id: m.id, ok: true }); }
    else if (m.type === 'run') self.postMessage({ id: m.id, ...(await run(m.code, m.check)) });
  } catch (err) { self.postMessage({ id: m.id, ok: false, fatal: m.type === 'boot', error: lastLine(err) }); }
};
