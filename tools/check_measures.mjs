// Runs measure solutions with js/dax.js, the engine the app uses, over content/db/pitstop.db.
// tools/build.py calls it with JSON on stdin, [{ where, solution, groupBy }], and reads JSON back:
// [{ where, error }] when a solution fails, or [{ where, rows, blank }] when it runs (blank: no rows and no total).
//   node tools/check_measures.mjs < measures.json
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const initSqlJs = createRequire(import.meta.url)(root + 'vendor/sql-wasm.js');
const SQL = await initSqlJs({ locateFile: f => root + 'vendor/' + f });
const db = new SQL.Database(readFileSync(root + 'content/db/pitstop.db'));
// js/dax.js is an ES module with no package.json to say so; importing its text works in every Node version
const dax = await import('data:text/javascript;base64,' + readFileSync(root + 'js/dax.js').toString('base64'));

const out = JSON.parse(readFileSync(0, 'utf8')).map(({ where, solution, groupBy }) => {
  try {
    const r = dax.runMeasure(db, solution, groupBy || []);
    return { where, rows: r.rows.length, blank: !r.rows.length && dax.cell(r.total) === '' };
  } catch (e) { return { where, error: e.message }; }
});
process.stdout.write(JSON.stringify(out));
