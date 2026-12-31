// Python worker: loads Pyodide from vendor/pyodide/ on first use, then runs one job at a time.
// Pyodide files are fetched from this site only; the service worker keeps them for offline use.
// numpy and pandas load the first time code imports them, so the first run downloads only the core.
const BASE = new URL('../vendor/pyodide/', import.meta.url).href;
const ROOT = new URL('../', import.meta.url).href;
const CODE = '<code>', CHECK = '<check>';   // file names in tracebacks, so a line number always points at the learner's code
const sleep = ms => new Promise(r => setTimeout(r, ms));
const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
class Told extends Error { }                 // a message ready to show: what went wrong and what to do

// The page's Content-Security-Policy does not reach a worker, so the same rule is kept here:
// code run in Python can open files from this site only (js.fetch, pyodide.http, XMLHttpRequest).
// WebSocket, EventSource, WebTransport and nested workers are removed; Python sockets then report the host as unreachable.
const ONLY_HERE = 'Python here can only open files from this site.';
const local = u => { try { return new URL(u instanceof Request ? u.url : String(u), self.location.href).origin === self.location.origin; } catch { return false; } };
const net = self.fetch.bind(self);
self.fetch = async (input, init) => {        // Pyodide's own fetches get one retry too, so a dropped connection does not end the start
  if (!local(input)) throw new TypeError(ONLY_HERE);
  try { const r = await net(input, init); if (r.status < 500) return r; } catch { }
  await sleep(800);
  return net(input, init);
};
if (self.XMLHttpRequest) {
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) { if (!local(url)) throw new TypeError(ONLY_HERE); return open.call(this, method, url, ...rest); };
}
for (const k of ['WebSocket', 'EventSource', 'WebTransport', 'Worker']) try { delete self[k]; } catch { }
for (const k of ['caches', 'FontFace', 'fonts']) try { Object.defineProperty(self, k, { value: undefined }); } catch { }   // both can fetch from other sites; Python never needs them
// Still open: import() of another site's script. Only a Content-Security-Policy header on this file could block it, and GitHub Pages sends none.

// Runs learner code and reports an error as plain fields: the type, the message, and the line in the learner's code.
const HARNESS = `
import asyncio, os, sys, traceback
from pyodide.code import eval_code_async

def _stop(status=0):   # os._exit would end Python for good and leave the page waiting
    raise SystemExit(status)
os._exit = _stop

# Work that learner code schedules for later (asyncio tasks, call_later) belongs to its run. When the run ends, its callbacks
# stop firing and its tasks are cancelled, so they can't print into the next run or keep Python busy between runs.
_shift_gen = [0]
def _shift_guard(loop):
    for name, at in (('call_soon', 0), ('call_later', 1), ('call_at', 1)):
        def wrapped(*args, _orig=getattr(loop, name), _at=at, **kw):
            gen, cb = _shift_gen[0], args[_at]
            def run(*a):
                if _shift_gen[0] == gen:
                    return cb(*a)
            return _orig(*args[:_at], run, *args[_at + 1:], **kw)
        setattr(loop, name, wrapped)
_shift_guard(asyncio.get_event_loop())

def _shift_end():
    _shift_gen[0] += 1
    for task in asyncio.all_tasks(asyncio.get_event_loop()):
        task.cancel()

async def _shift_exec(source, ns, filename):
    try:
        await eval_code_async(source, globals=ns, filename=filename)
    except BaseException as e:
        line = e.lineno if isinstance(e, SyntaxError) and e.filename == filename else None
        if line is None:
            for frame in traceback.extract_tb(e.__traceback__):
                if frame.filename == filename:
                    line = frame.lineno
        try:
            text = e.msg if isinstance(e, SyntaxError) else str(e)
        except Exception:
            text = ''
        return {'type': type(e).__name__, 'text': text or '', 'line': line,
                'module': e.name if isinstance(e, ModuleNotFoundError) else None}
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
`;

let py = null, dbBytes = null, shiftExec = null, shiftEnd = null, findImports = null, wheels = {}, needs = {}, sink = [], inputAsked = false;
const loaded = new Set(), imported = new Set();

async function download(files, what) {   // fetch once with real byte counts, so the progress line is honest; Pyodide's own fetch then comes from the cache
  const total = files.reduce((a, f) => a + f[1], 0); let got = 0, last = 0;
  const tell = () => self.postMessage({ type: 'progress', got, total, what });
  for (const [f] of files) {
    for (let tries = 1; ; tries++) {     // one retry: a dropped connection should not end the download
      let part = 0;
      try {
        const r = await net(BASE + f);
        if (!r.ok) {
          if (r.status < 500 || tries === 2) throw new Told(`${what} did not download (${f}, HTTP ${r.status}). Reload the page, then run it again.`);
          await sleep(800); continue;
        }
        const rd = r.body.getReader();
        for (;;) {
          const { done, value } = await rd.read(); if (done) break;
          part += value.length; got += value.length;
          if (got - last > 200000) { last = got; tell(); }
        }
        break;
      } catch (err) {
        got -= part;
        if (err instanceof Told) throw err;
        if (tries === 2) throw new Told(`${what} did not download. Check your connection, then run it again.`);
        await sleep(800);
      }
    }
  }
  got = total; tell();
}

async function boot(m) {
  wheels = m.wheels; needs = m.needs;
  await download(m.core, 'Python');
  const { loadPyodide } = await import(BASE + 'pyodide.mjs');
  const p = await loadPyodide({ indexURL: BASE });
  p.setStdin({ stdin: () => { inputAsked = true; return null; } });   // no keyboard here: input() reads the end of input, and the message says to use a variable
  const outText = new TextDecoder(), errText = new TextDecoder();
  p.setStdout({ write: b => { sink.push(outText.decode(b, { stream: true })); return b.length; } });
  p.setStderr({ write: b => { sink.push(errText.decode(b, { stream: true })); return b.length; } });
  p.runPython(HARNESS);
  shiftExec = p.globals.get('_shift_exec'); shiftEnd = p.globals.get('_shift_end');
  findImports = p.pyodide_py.code.find_imports;
  let db;
  try { db = await fetch(ROOT + 'content/db/pitstop.db'); }
  catch { throw new Told('The practice database did not load. Check your connection, then run it again.'); }
  if (!db.ok) throw new Told(`The practice database did not load (HTTP ${db.status}). Reload the page, then run it again.`);
  dbBytes = new Uint8Array(await db.arrayBuffer());
  py = p;                                 // only a complete start counts, so a failed one is never reused
}

async function prepare(code, check) {     // download and import the packages this code uses, before the time limit starts
  const names = new Set();
  for (const src of [code, check]) {
    if (!src) continue;
    const p = findImports(src);
    try { for (const n of p.toJs()) names.add(n.split('.')[0]); } finally { p.destroy(); }
  }
  const want = [...names].filter(n => needs[n]).sort();   // any other import fails in Python, with a message that says to remove it
  const pkgs = [...new Set(want.flatMap(n => needs[n]))].filter(p => !loaded.has(p));
  if (pkgs.length) {
    const what = list(want.filter(n => needs[n].some(p => pkgs.includes(p))));
    await download(pkgs.map(p => wheels[p]), what);
    await py.loadPackage(pkgs, { messageCallback: () => { }, errorCallback: () => { } });
    for (const p of pkgs) {
      if (!(p in py.loadedPackages)) throw new Told(`${what} did not load. Reload the page, then run it again.`);
      loaded.add(p);
    }
  }
  for (const n of want) if (!imported.has(n)) { try { py.pyimport(n).destroy(); } catch { } imported.add(n); }
}

async function attempt(src, ns, file) {
  const r = await shiftExec(src, ns, file);
  if (r == null) return null;
  try {
    const f = r.toJs({ dict_converter: Object.fromEntries });
    if (f.type === 'EOFError' && inputAsked) f.input = true;
    return f;
  } finally { r.destroy(); }
}

const OUT_MAX = 200000;                   // a page can't lay out millions of characters quickly (WebKit takes minutes), so long output is cut
const shorten = t => t.length <= OUT_MAX ? t
  : `${t.slice(0, OUT_MAX)}\n\nThe output stops here: it was ${t.length.toLocaleString('en-IN')} characters, and this shows the first ${OUT_MAX.toLocaleString('en-IN')}. Print less, for example df.head() instead of df.`;

async function run(m) {
  await prepare(m.code, m.check);
  py.FS.writeFile('pitstop.db', dbBytes);            // a fresh copy each run, so one run's changes never leak into the next
  sink = []; inputAsked = false;
  const ns = py.globals.get('dict')(); ns.set('__name__', '__main__');
  const done = extra => ({ out: shorten(sink.join('').replace(/\n+$/, '')), pkgs: [...loaded], ...extra });
  self.postMessage({ type: 'started', id: m.id });   // the time limit starts here: downloads and package loading do not count
  try {
    let fault = await attempt(m.code, ns, CODE);
    if (fault) return done({ ok: false, fault });
    if (m.check) { fault = await attempt(m.check, ns, CHECK); if (fault) return done({ ok: true, passed: false, fault }); }
    return done({ ok: true, passed: true });
  } finally { ns.destroy(); try { shiftEnd(); } catch { } }
}

const plain = (err, what) => {            // an unexpected failure, with the browser's own words kept short
  if (err instanceof Told) return err.message;
  const why = String((err && err.message) || err || '').trim().split('\n')[0].replace(/[.\s]+$/, '').slice(0, 160);
  return `${what}${why ? ` (${why})` : ''}. Reload the page, then run it again.`;
};

let chain = Promise.resolve();            // one job at a time, even if two messages arrive together
self.onmessage = e => {
  const m = e.data;
  if (m.type === 'run') self.postMessage({ type: 'ack', id: m.id });   // at once: no ack means something is keeping Python busy
  chain = chain.then(async () => {
    try {
      if (m.type === 'boot') { if (!py) await boot(m); self.postMessage({ id: m.id, ok: true }); }
      else if (m.type === 'run') self.postMessage({ id: m.id, ...(await run(m)) });
    } catch (err) { self.postMessage({ id: m.id, ok: false, error: plain(err, m.type === 'boot' ? 'Python did not start' : 'Python stopped unexpectedly') }); }
  });
};
