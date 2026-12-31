// Interactive step types. Each returns { el, check?, selfPaced? }.
//   check() -> null (not answered yet) | { notYet: string } (not graded; the text says what to fix) | { correct: bool, note?: string }
//   check() may also throw plain(message) when the answer can't be marked yet; views.js shows that message on the Check bar without counting a try.
//   selfPaced steps call ctx.finish(result) themselves (reveal, speak, ideas).
import { md, esc } from './content.js';
import * as Py from './pyrun.js';
import { calc, gradeSheet, show, isErr, colName, cellAt } from './formula.js';
import { runMeasure, cell, same as sameValue } from './dax.js';

const h = (tag, attrs = {}, html = '') => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
  }
  if (html) el.innerHTML = html; return el;
};
const shuffle = (a, seed) => {               // deterministic per step, so a retry shows the same order
  const r = [...a]; let x = seed || 7;
  for (let i = r.length - 1; i > 0; i--) { x = (x * 9301 + 49297) % 233280; const j = Math.floor((x / 233280) * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
};
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path pathLength="1" d="M6.5 6.5l11 11"/><path pathLength="1" d="M17.5 6.5l-11 11"/></svg>';
const seedOf = s => [...String(s)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 100000, 17);
let dbReady = false;
const plain = message => Object.assign(new Error(message), { plain: true });   // a message for the Check bar
const num = s => { const v = parseFloat(String(s).replace(/[,₹%\s]/g, '').replace('−', '-')); return Number.isFinite(v) ? v : null; };

export const Activities = {
  read(step) {
    return { el: h('div', { class: 'read' }, (step.figure || '') + md(step.md)) };
  },

  mcq(step) {   // answer keys: a lettered badge, pressed in when chosen; a wrong pick on a first try is set aside, not hidden
    const el = h('div', { class: 'q' }, md(step.prompt)); let pick = null;
    const opts = h('div', { class: 'opts', role: 'radiogroup' });
    const order = step.shuffle === false ? step.options.map((_, i) => i) : shuffle(step.options.map((_, i) => i), seedOf(step.prompt));
    order.forEach((i, k) => {
      const b = h('button', { class: 'ans', role: 'radio', 'aria-checked': 'false', type: 'button', 'data-i': i }, `<span class="badge" aria-hidden="true">${'ABCDEFGH'[k]}</span><span class="a-text">${md(step.options[i])}</span>`);
      b.onclick = () => { if (b.classList.contains('is-wrong')) return; pick = i; opts.querySelectorAll('.ans').forEach(o => o.setAttribute('aria-checked', String(o === b))); };
      opts.append(b);
    });
    el.append(opts);
    const btns = [...opts.querySelectorAll('.ans')];
    const mark = (b, cls, glyph) => { b.classList.add(cls); b.querySelector('.badge').innerHTML = glyph; };
    return {
      el, check: () => pick === null ? null : { correct: pick === step.answer, note: pick === step.answer ? '' : `Answer: ${step.options[step.answer]}` },
      retry: () => { const b = btns.find(x => Number(x.dataset.i) === pick); if (!b) return;
        mark(b, 'is-wrong', CROSS); b.setAttribute('aria-checked', 'false'); b.setAttribute('aria-disabled', 'true');
        b.append(h('span', { class: 'why' }, 'Not this one')); pick = null; },
      reveal: () => btns.forEach(b => { const i = Number(b.dataset.i); b.setAttribute('aria-checked', 'false');
        if (i === step.answer) mark(b, 'is-right', TICK); else if (i === pick || b.classList.contains('is-wrong')) mark(b, 'is-wrong', CROSS); else b.classList.add('is-dim'); })
    };
  },

  number(step) {
    const el = h('div', { class: 'q' }, md(step.prompt));
    const row = h('label', { class: 'numrow' });
    const inp = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Your answer' });
    row.append(inp); if (step.unit) row.append(h('span', { class: 'unit' }, esc(step.unit)));
    el.append(row);
    return {
      el, focus: inp, check: () => {
        const v = num(inp.value); if (v === null) return null;
        const tol = step.tolerance ?? Math.max(0.01, Math.abs(step.answer) * 0.005);
        const ok = Math.abs(v - step.answer) <= tol;
        return { correct: ok, note: ok ? '' : `Answer: ${step.answer.toLocaleString('en-IN')}${step.unit ? ' ' + step.unit : ''}` };
      },
      reveal: r => inp.classList.add(r.correct ? 'right' : 'wrong')
    };
  },

  order(step) {   // tap items in the right sequence; tap a placed item to send it back
    const el = h('div', { class: 'q' }, md(step.prompt));
    const placed = h('ol', { class: 'placed', 'aria-label': 'Your order' });
    const pool = h('div', { class: 'pool' }); const picked = [];
    const draw = () => {
      placed.innerHTML = ''; pool.innerHTML = '';
      picked.forEach((i, k) => { const li = h('li', {}, ''); const b = h('button', { type: 'button', class: 'chip on' }, md(step.items[i])); b.onclick = () => { picked.splice(k, 1); draw(); }; li.append(b); placed.append(li); });
      shuffle(step.items.map((_, i) => i), seedOf(step.prompt)).filter(i => !picked.includes(i)).forEach(i => {
        const b = h('button', { type: 'button', class: 'chip' }, md(step.items[i])); b.onclick = () => { picked.push(i); draw(); }; pool.append(b);
      });
    };
    draw(); el.append(placed, pool);
    return { el, check: () => picked.length < step.items.length ? null : { correct: picked.every((v, k) => v === k), note: 'Right order: ' + step.items.map((x, k) => `${k + 1}. ${x}`).join('  ') } };
  },

  buckets(step) { // put each item in a bucket
    const el = h('div', { class: 'q' }, md(step.prompt)); const choice = {};
    const list = h('div', { class: 'bucket-list' });
    shuffle(step.items.map((_, i) => i), seedOf(step.prompt)).forEach(i => {
      const row = h('div', { class: 'bucket-row', 'data-i': i }); row.append(h('div', { class: 'bucket-item' }, md(step.items[i].text)));
      const chips = h('div', { class: 'chips', role: 'radiogroup' });
      step.buckets.forEach((b, bi) => {
        const c = h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': 'false' }, esc(b));
        c.onclick = () => { choice[i] = bi; chips.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-checked', String(x === c))); };
        chips.append(c);
      });
      row.append(chips); list.append(row);
    });
    el.append(list);
    return {
      el, check: () => {
        if (Object.keys(choice).length < step.items.length) return null;
        const wrong = step.items.filter((it, i) => step.buckets[choice[i]] !== it.bucket);
        return { correct: wrong.length === 0, note: wrong.length ? 'Check: ' + wrong.map(w => `${w.text} belongs in "${w.bucket}"`).join('; ') : '' };
      },
      reveal: () => list.querySelectorAll('.bucket-row').forEach(row => { const i = Number(row.dataset.i); if (step.buckets[choice[i]] !== step.items[i].bucket) row.classList.add('wrong'); })
    };
  },

  slider(step) {  // estimation on a log scale; scored by how close in orders of magnitude
    const el = h('div', { class: 'q' }, md(step.prompt));
    const lo = Math.log10(step.min), hi = Math.log10(step.max);
    const out = h('output', { class: 'big-num' }, '–'); let moved = false;
    const r = h('input', { type: 'range', min: 0, max: 1000, value: 500, 'aria-label': 'Your estimate' });
    const val = () => { const v = 10 ** (lo + (hi - lo) * r.value / 1000); const p = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; };
    r.oninput = () => { moved = true; out.textContent = val().toLocaleString('en-IN') + (step.unit ? ' ' + step.unit : ''); };
    el.append(out, r);
    return { el, check: () => { if (!moved) return null; const ratio = val() / step.answer; const ok = ratio >= 1 / (step.factor || 2) && ratio <= (step.factor || 2); return { correct: ok, note: `A reasoned estimate is about ${step.answer.toLocaleString('en-IN')}${step.unit ? ' ' + step.unit : ''}. Within ×${step.factor || 2} counts as a good estimate.` }; } };
  },

  sql(step, ctx) {
    const el = h('div', { class: 'q sql' }, md(step.prompt));
    const ta = h('textarea', { class: 'code', rows: 6, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'SQL query' });
    ta.value = step.starter || '';
    const out = h('div', { class: 'result', 'aria-live': 'polite' });
    const run = h('button', { type: 'button', class: 'key run' }, 'Run query');
    const status = h('span', { class: 'run-status' });
    const bar = h('div', { class: 'run-row' }); bar.append(run, status);
    let last = null;
    const shown = () => out.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const exec = async () => {
      let db; run.disabled = true;
      if (!dbReady) out.innerHTML = '<p class="muted">Loading the practice database…</p>';
      try { db = await ctx.db(); dbReady = true; }
      catch { run.disabled = false; last = null; status.textContent = 'Not run'; out.innerHTML = '<p class="err">The practice database didn’t load. Check your connection, then run the query again.</p>'; shown(); return; }
      try { const r = db.exec(ta.value); last = r[0] || { columns: [], values: [] }; out.innerHTML = table(last); status.textContent = last.values.length === 1 ? '1 row' : `${last.values.length.toLocaleString('en-IN')} rows`; }
      catch (e) { last = null; out.innerHTML = `<p class="err">${esc(e.message)}</p>`; status.textContent = 'Error, see below'; }
      run.disabled = false; shown();       // the result must never sit hidden behind the bottom bar
    };
    run.onclick = exec;
    if (step.schema) el.append(h('details', { class: 'schema' }, `<summary>Tables you can use</summary>${md(step.schema)}`));
    const con = h('div', { class: 'console' }); con.append(ta, bar);
    el.append(con, out);
    return {
      el, focus: ta, check: async () => {
        await exec(); if (!last) return null;
        const db = await ctx.db(); const ref = db.exec(step.solution)[0] || { columns: [], values: [] };
        const norm = r => r.values.map(row => row.map(v => typeof v === 'number' ? Math.round(v * 100) / 100 : String(v).trim().toLowerCase()).join('|'));
        const a = norm(last), b = norm(ref);
        const same = a.length === b.length && (step.ordered ? a.every((x, i) => x === b[i]) : [...a].sort().join('\n') === [...b].sort().join('\n'));
        return { correct: same, note: same ? '' : `One query that works:\n${step.solution}` };
      }
    };
  },

  python(step) {   // Python runs in a Pyodide worker; "check" is Python run after the learner's code, in the same namespace
    const el = h('div', { class: 'q sql py' }, md(step.prompt));
    const ta = h('textarea', { class: 'code', rows: 8, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Python code' });
    ta.value = step.starter || '';
    const out = h('div', { class: 'result', 'aria-live': 'polite' });
    const run = h('button', { type: 'button', class: 'key run' }, 'Run code');
    const status = h('span', { class: 'run-status' });
    const bar = h('div', { class: 'run-row' }); bar.append(run, status);
    const shown = () => out.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const pre = text => text ? `<pre class="py-out">${esc(text)}</pre>` : '';
    const err = text => `<p class="err">${esc(text)}</p>`;
    let waiting = 0, asking = null;   // runs waiting or running (Python takes one at a time), and the download question on screen
    const ask = need => asking ||= new Promise(res => {   // one plain question before any download
      const size = Py.mb(need.bytes), pk = Py.list(need.names);
      const text = need.core ? `Python runs on this device. ${pk ? `This code also uses ${pk}, so the first run downloads` : 'The first run downloads'} ${size} once. After that it works offline.`
        : `This code uses ${pk}, which is not on this device yet. It downloads ${size} once. After that it works offline.`;
      out.innerHTML = `<div class="py-ask"><p>${esc(text)}</p><button type="button" class="key primary py-get">Download ${esc(Py.list(need.core ? ['Python', ...need.names] : need.names))} (${size})</button></div>`;
      status.textContent = 'Not run'; shown();
      out.querySelector('.py-get').onclick = () => { asking = null; res(); };
    });
    const progress = (got, total, what) => {
      out.innerHTML = `<p class="muted py-progress">${got < total ? `Downloading ${esc(what)}: ${Py.mb(got)} of ${Py.mb(total)}` : `Starting ${esc(what)}…`}</p>`;
    };
    const exec = async withCheck => {   // { passed } | { failed: note } | { error: message }
      const code = ta.value, check = withCheck ? step.check : '';
      waiting++; run.disabled = true; status.textContent = '';
      try {
        const need = await Py.need(code, check);
        if (need) await ask(need);
        out.innerHTML = `<p class="muted">${Py.started() ? 'Running…' : 'Starting Python…'}</p>`; status.textContent = 'Running';
        const r = await Py.run(code, check, progress);
        if (r.timeout) { status.textContent = 'Stopped'; out.innerHTML = err(r.error); return { error: r.error }; }
        if (!r.ok) { status.textContent = 'Error, see below'; out.innerHTML = pre(r.out) + err(r.error); return { error: r.error }; }
        if (!r.passed) { status.textContent = 'Check failed'; out.innerHTML = pre(r.out) + err(r.failed); return { failed: r.failed }; }
        status.textContent = 'Ran'; out.innerHTML = pre(r.out) || '<p class="muted">The code ran and printed nothing.</p>';
        return { passed: true };
      } catch (e) {                      // Python could not start: the message says why and what to do
        status.textContent = 'Not run'; out.innerHTML = err(e.message);
        return { error: e.message };
      } finally { if (--waiting === 0) run.disabled = false; shown(); }
    };
    run.onclick = () => exec(false);
    if (step.schema) el.append(h('details', { class: 'schema' }, `<summary>Tables you can use</summary>${md(step.schema)}`));
    const con = h('div', { class: 'console' }); con.append(ta, bar);
    el.append(con, out);
    return {
      el, focus: ta, check: async () => {
        if (!ta.value.trim()) return null;
        const r = await exec(true);
        if (r.passed) return { correct: true, note: '' };
        if (r.failed) return { correct: false, note: r.failed };
        // like the SQL step, code that stops with an error is not graded and costs no try
        return { notYet: 'The code did not finish, so it was not checked. Fix the problem shown above, then check again.' };
      }
    };
  },

  sheet(step) {  // a small spreadsheet: type a formula into the target cell, see the value or the Excel error, grade the value
    const el = h('div', { class: 'q sql sheet-step' }, md(step.prompt));   // not .sheet: that class is the bottom sheet
    const tgt = cellAt(step.target), grid = step.grid || [];
    const rows = Math.max(grid.length, tgt.r + 1), cols = Math.max(...grid.map(r => r.length), tgt.c + 1);
    let head = '<th scope="col"><span class="sr-only">Row</span></th>'; for (let c = 0; c < cols; c++) head += `<th scope="col">${colName(c)}</th>`;
    let body = ''; const loops = new Set();
    for (let r = 0; r < rows; r++) {
      body += `<tr><th scope="row">${r + 1}</th>`;
      for (let c = 0; c < cols; c++) {
        const raw = grid[r] ? grid[r][c] : undefined; const isT = r === tgt.r && c === tgt.c;
        let v = raw === undefined || raw === null ? '' : raw, isNum = typeof raw === 'number';
        if (typeof v === 'string' && v.startsWith('=')) { try { const res = calc(v, grid, { r, c }); res.loops.forEach(x => loops.add(x)); isNum = typeof res.value === 'number'; v = show(res.value); } catch { v = '#VALUE!'; } }
        else v = show(v);
        body += `<td class="${isT ? 'target' : isNum ? 'n' : ''}"${isT ? ' data-target=""' : ''}>${isT ? '' : esc(v)}</td>`;   // numbers sit on the right, as in Excel
      }
      body += '</tr>';
    }
    const sheetEl = h('div', { class: 'tbl sheet-grid' }, `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
    // tools/build.py refuses grids like this; if one gets through, say what Excel would warn about
    const loopNote = loops.size ? h('p', { class: 'err sheet-loop' }, esc(`Circular reference: ${[...loops].join(', ')} ${loops.size === 1 ? 'uses its own value' : 'depend on each other in a loop'}, so Excel shows 0 there.`)) : null;
    const cellOut = sheetEl.querySelector('[data-target]');
    const ta = h('input', { type: 'text', class: 'code', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', enterkeyhint: 'go', 'aria-label': `Formula for cell ${step.target}`, placeholder: '=' });
    ta.value = step.starter || '';
    const name = h('span', { class: 'cell-name', 'aria-hidden': 'true' }, esc(step.target));
    const fbar = h('div', { class: 'formula-bar' }); fbar.append(name, ta);
    const out = h('div', { class: 'result', 'aria-live': 'polite' });
    const run = h('button', { type: 'button', class: 'key run' }, 'Run formula');
    const status = h('span', { class: 'run-status' });
    const bar = h('div', { class: 'run-row' }); bar.append(run, status);
    let last = null;
    const shown = () => {   // the target cell inside a wide grid, then the message: never left behind the bottom bar
      const cr = cellOut.getBoundingClientRect(), br = sheetEl.getBoundingClientRect();
      if (cr.left < br.left || cr.right > br.right) sheetEl.scrollLeft += cr.left - br.left - (br.width - cr.width) / 2;
      out.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    const exec = () => { work(); shown(); };
    const work = () => {
      const f = ta.value.trim(); last = null; cellOut.textContent = ''; cellOut.classList.remove('bad');
      if (!f) { out.innerHTML = `<p class="err">Type a formula for ${esc(step.target)} first, starting with =.</p>`; status.textContent = 'Not run'; return; }
      if (!f.startsWith('=')) { out.innerHTML = '<p class="err">Start the formula with an equals sign, for example =SUM(B2:B5). Without it, the cell holds plain text.</p>'; status.textContent = 'Not run'; return; }
      try {
        const g = gradeSheet(step, f), v = g.value; last = g;
        cellOut.textContent = show(v);
        if (g.self) { cellOut.classList.add('bad'); out.innerHTML = `<p class="err">${esc(g.message)}</p>`; status.textContent = 'Circular reference'; }
        else if (isErr(v)) { cellOut.classList.add('bad'); out.innerHTML = `<p class="err">${esc(v.code)}: ${esc(ERR_HELP[v.code] || 'Excel can’t calculate this formula. Check each cell and function it uses.')}</p>`; status.textContent = 'Error, see below'; }
        else if (typeof v === 'string') { out.innerHTML = `<p class="muted">${esc(step.target)} shows the text <span class="sheet-text">“${esc(v)}”</span></p>`; status.textContent = show(v); }
        else { out.innerHTML = `<p class="muted">${esc(step.target)} shows ${esc(show(v))}</p>`; status.textContent = show(v); }
      } catch (e) { out.innerHTML = `<p class="err">${esc(e.message)}</p>`; status.textContent = 'Error, see below'; }
    };
    run.onclick = exec;
    ta.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); exec(); } });
    const con = h('div', { class: 'console' }); con.append(fbar, bar);
    el.append(...[sheetEl, loopNote, con, out].filter(Boolean));
    return {
      el, focus: ta, check: () => {   // grading lives in formula.js, so tools/build.py checks each solution with the same rules
        exec(); if (!ta.value.trim()) return null;
        if (!last) return { notYet: 'This formula can’t be worked out yet. Fix it using the message under it, then check again.' };   // not graded, so no try used
        return { correct: last.correct, note: last.note };
      }
    };
  },

  measure(step, ctx) {   // DAX-style measure, evaluated by js/dax.js over the practice database, graded against the solution's table
    const el = h('div', { class: 'q sql measure' }, md(step.prompt));
    const ta = h('textarea', { class: 'code', rows: 6, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', 'aria-label': 'DAX measure' });
    ta.value = step.starter || '';
    const out = h('div', { class: 'result', 'aria-live': 'polite' });
    const run = h('button', { type: 'button', class: 'key run' }, 'Run measure');
    const status = h('span', { class: 'run-status' });
    const bar = h('div', { class: 'run-row' }); bar.append(run, status);
    let last = null, why = '';   // why the last run gave no table: 'empty', 'error' or 'db'
    const shown = () => out.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const exec = async () => {
      let db; run.disabled = true;
      if (!dbReady) out.innerHTML = '<p class="muted">Loading the practice database…</p>';
      try { db = await ctx.db(); dbReady = true; }
      catch { run.disabled = false; last = null; why = 'db'; status.textContent = 'Not run'; out.innerHTML = '<p class="err">The practice database didn’t load. Check your connection, then run the measure again.</p>'; shown(); return; }
      try { last = runMeasure(db, ta.value, step.groupBy || []); why = ''; out.innerHTML = measureTable(last); status.textContent = last.rows.length === 1 ? '1 row' : `${last.rows.length.toLocaleString('en-IN')} rows`; }
      catch (e) { last = null; why = ta.value.trim() ? 'error' : 'empty'; out.innerHTML = `<p class="err">${esc(e.message)}</p>`; status.textContent = 'Error, see below'; }
      run.disabled = false; shown();
    };
    run.onclick = exec;
    if (step.schema) el.append(h('details', { class: 'schema' }, `<summary>Tables you can use</summary>${md(step.schema)}`));
    const con = h('div', { class: 'console' }); con.append(ta, bar);
    el.append(con, out);
    return {
      el, focus: ta, check: async () => {
        await exec();
        if (!last) {
          if (why === 'empty') return null;
          throw plain(why === 'db' ? 'The practice database didn’t load, so your measure can’t be checked yet. Check your connection, then press Check again.'
            : 'Your measure has an error, shown above. Fix it, then press Check again.');
        }
        let ref;   // tools/build.py runs every solution, so this only fails if the course itself is broken
        try { ref = runMeasure(await ctx.db(), step.solution, step.groupBy || []); }
        catch (e) { throw plain(`This question can’t be marked, because its model answer doesn’t run: ${String(e.message).replace(/\.?$/, '.')} This is a fault in the course, not in your measure. Leave the lesson with the cross at the top.`); }
        // rows pair up by their labels (in order when step.ordered), then each value is compared as a number, not as rounded text
        const rowsOf = r => [...r.rows.map(row => ({ k: row.slice(0, -1).map(v => String(v ?? '').trim().toLowerCase()).join('|'), v: row[row.length - 1] })), { k: '\u0000total', v: r.total }];
        const byLabel = (x, y) => x.k < y.k ? -1 : x.k > y.k ? 1 : 0;
        const a = rowsOf(last), b = rowsOf(ref); if (!step.ordered) { a.sort(byLabel); b.sort(byLabel); }
        const same = a.length === b.length && a.every((x, i) => x.k === b[i].k && sameValue(x.v, b[i].v));
        return { correct: same, note: same ? '' : `The numbers don’t match the expected table. One measure that works:\n${step.solution}` };
      }
    };
  },

  reveal(step, ctx) {  // predict first (generation effect), then compare and grade yourself
    const el = h('div', { class: 'q' }, md(step.prompt));
    const ta = h('textarea', { rows: 4, placeholder: 'Write your answer before you reveal', 'aria-label': 'Your answer' });
    const btn = h('button', { type: 'button', class: 'key primary' }, 'Reveal the answer');
    const ans = h('div', { class: 'reveal-answer', hidden: '' }, md(step.answer));
    const grade = h('div', { class: 'grade', hidden: '' }, '<p>How close were you?</p>');
    [['missed', 'Missed it'], ['partly', 'Partly'], ['got', 'Got it']].forEach(([k, label]) => {
      const b = h('button', { type: 'button', class: 'key grade-key' }, label); b.onclick = () => ctx.finish({ correct: k !== 'missed', self: k, text: ta.value }); grade.append(b);
    });
    btn.onclick = () => { ans.hidden = false; grade.hidden = false; btn.hidden = true; ta.readOnly = true; };
    el.append(ta, btn, ans, grade);
    return { el, focus: ta, selfPaced: true };
  },

  ideas(step, ctx) {  // timed divergent round, then converge: pick one and justify it
    const el = h('div', { class: 'q' }, md(step.prompt));
    const secs = step.seconds || 240; let left = secs, timer = null;
    const clock = h('div', { class: 'clock' }, fmt(left));
    const ta = h('textarea', { rows: 8, placeholder: 'One idea per line. Quantity first, judge later.', 'aria-label': 'Your ideas', disabled: '' });
    const start = h('button', { type: 'button', class: 'key primary' }, `Start ${secs / 60}-minute round`);
    const pickBox = h('div', { hidden: '' }, md(step.converge || 'Now pick your best idea and say why in one line.'));
    const why = h('textarea', { rows: 2, 'aria-label': 'Best idea and why' });
    const done = h('button', { type: 'button', class: 'key primary' }, 'Save round');
    pickBox.append(why, done);
    start.onclick = () => {
      ta.disabled = false; ta.focus(); start.hidden = true;
      timer = setInterval(() => { left--; clock.textContent = fmt(left); if (left <= 0) { clearInterval(timer); ta.readOnly = true; pickBox.hidden = false; } }, 1000);
    };
    done.onclick = () => { clearInterval(timer); const n = ta.value.split('\n').filter(x => x.trim()).length; ctx.finish({ correct: n >= (step.target || 8), self: `${n} ideas`, text: ta.value + '\n\nBest: ' + why.value }); };
    const early = h('button', { type: 'button', class: 'key' }, 'I’m done early');
    early.onclick = () => { left = 0; clearInterval(timer); ta.readOnly = true; pickBox.hidden = false; early.hidden = true; };
    el.append(clock, start, ta, early, pickBox);
    return { el, selfPaced: true };
  },

  speak(step, ctx) {  // spoken answer via the keyboard's dictation key; rubric self-score; optional AI feedback in the Claude app
    const el = h('div', { class: 'q' }, md(step.prompt));
    const tip = h('p', { class: 'tip' }, 'Tap the box, then the microphone key on your keyboard, and answer out loud. Aim for about two minutes.');
    const secs = step.seconds || 120; let left = secs, timer = null;
    const clock = h('div', { class: 'clock' }, fmt(left));
    const ta = h('textarea', { rows: 8, 'aria-label': 'Your spoken answer' });
    ta.addEventListener('focus', () => { if (!timer) timer = setInterval(() => { left--; clock.textContent = fmt(Math.max(0, left)); if (left <= 0) clearInterval(timer); }, 1000); }, { once: true });
    const rub = h('fieldset', { class: 'rubric' }, '<legend>Score yourself honestly</legend>');
    step.rubric.forEach((r, i) => rub.append(h('label', {}, `<input type="checkbox" value="${i}"> ${esc(r)}`)));
    const model = h('details', { class: 'model' }, `<summary>See a strong answer</summary>${md(step.model)}`);
    const copy = h('button', { type: 'button', class: 'key' }, 'Copy for feedback in the Claude app');
    copy.onclick = async () => {
      const prompt = `You are an interviewer for analyst roles in India. Score my answer to this question out of 10 against the rubric, then give the 3 most useful fixes and a stronger version.\n\nQuestion: ${step.prompt.replace(/\*\*/g, '')}\n\nRubric:\n${step.rubric.map(r => '- ' + r).join('\n')}\n\nMy answer:\n${ta.value}`;
      try { await navigator.clipboard.writeText(prompt); copy.textContent = 'Copied. Paste it into the Claude app'; } catch { copy.textContent = 'Copy failed. Select the text and copy it'; }
    };
    const save = h('button', { type: 'button', class: 'key primary' }, 'Save answer');
    save.onclick = () => { clearInterval(timer); const score = rub.querySelectorAll('input:checked').length; ctx.finish({ correct: score >= Math.ceil(step.rubric.length * 0.6), self: `${score}/${step.rubric.length}`, text: ta.value }); };
    el.append(tip, clock, ta, rub, model, copy, save);
    return { el, focus: null, selfPaced: true };
  }
};

const ERR_HELP = {
  '#DIV/0!': 'the formula divides by zero or by an empty cell. Check the cell you divide by.',
  '#N/A': 'the value you looked up isn’t in the lookup range. Check the spelling, or use exact match.',
  '#VALUE!': 'a text value is used where a number is needed, or an argument is the wrong kind. Check each cell the formula uses.',
  '#REF!': 'the formula points outside the range it was given. Check the column or row number.',
  '#NAME?': 'Excel doesn’t recognise a name in the formula. Check the function name, and put text inside quote marks.',
  '#NUM!': 'the numbers can’t give a result, such as a rate that never converges. Check the inputs.',
  '#NULL!': 'two ranges are separated by a space, which asks for the cells they share, and they share none. Put a comma between separate ranges, as in =SUM(A2:A5,C2:C5), or a colon inside one range, as in A2:C5.'
};
function fmt(s) { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function table(r) {
  if (!r.columns.length) return '<p class="muted">The query ran but returned no rows.</p>';
  const rows = r.values.slice(0, 50);
  return `<div class="tbl"><table><thead><tr>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(v => `<td>${v === null ? '<span class="muted">NULL</span>' : esc(typeof v === 'number' ? Math.round(v * 100) / 100 : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${r.values.length > 50 ? `<p class="muted">Showing 50 of ${r.values.length} rows</p>` : ''}`;
}

function measureTable(r) {
  // rates and shares below 1 keep 4 significant figures (0.01495), so two close rates never look the same; larger numbers keep 2 decimals
  const fmt = v => v === null ? '' : typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-IN', v !== 0 && Math.abs(v) < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 }) : cell(v);
  const g = r.columns.length - 1;
  const body = r.rows.map(row => `<tr>${row.map((v, i) => `<td${i >= g ? ' class="n"' : ''}>${esc(i < g ? (v ?? '') : fmt(v))}</td>`).join('')}</tr>`).join('');
  const total = `<tr class="total">${g ? `<th scope="row"${g > 1 ? ` colspan="${g}"` : ''}>Total</th>` : ''}<td class="n">${esc(fmt(r.total))}</td></tr>`;
  return `<div class="tbl"><table><thead><tr>${r.columns.map((c, i) => `<th${i >= g ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${body}${total}</tbody></table></div>${!r.rows.length && g ? '<p class="muted">Every row is blank, so the visual shows only the total.</p>' : ''}`;
}
