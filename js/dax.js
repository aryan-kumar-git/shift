// DAX-style measures for SHIFT, compiled to SQL and run with sql.js on the practice database (pitstop.db).
// Power BI Desktop is Windows-only, so the app evaluates the course's subset of DAX itself.
// Each function follows its page on learn.microsoft.com/dax; behaviour notes sit beside each one.
//   runMeasure(db, 'Revenue = SUM(sales[price_paid])', ['dealers[zone]'])
//     -> { name, columns: ['zone', 'Revenue'], rows: [['East', 16724000], …], total: 204000000 }
// Model: sales, leads and service_jobs (facts) each link to dealers by dealer_id and to models by model_id.
// Filters on dealers or models flow to the facts (one-to-many, single direction); filters on one fact table
// do not reach another fact table or the dimensions.

const FACTS = ['sales', 'leads', 'service_jobs'];
const KEYS = { dealers: 'dealer_id', models: 'model_id' };

export class DaxError extends Error {}
const fail = m => { throw new DaxError(m); };

// ---------- schema (read once from the database) ----------
const schemas = new WeakMap();
function schemaOf(db) {
  if (schemas.has(db)) return schemas.get(db);
  const s = {};
  for (const [t] of db.exec("SELECT name FROM sqlite_master WHERE type = 'table'")[0].values) {
    s[t.toLowerCase()] = { name: t, cols: db.exec(`PRAGMA table_info("${t}")`)[0].values.map(r => r[1]) };
  }
  schemas.set(db, s); return s;
}
const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

// ---------- tokens ----------
const RX = [
  ['ws', /\s+/y], ['ws', /\/\/[^\n]*|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y],
  ['num', /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y], ['str', /"((?:[^"]|"")*)"/y],
  ['tbl', /'((?:[^']|'')*)'/y], ['col', /\[([^\]]*)\]/y], ['id', /[A-Za-z_][A-Za-z0-9_.]*/y],
  ['op', /&&|\|\||<>|<=|>=|==|[-+*/^&=<>(),{}]/y]
];
function lex(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    let hit = null;
    for (const [k, rx] of RX) { rx.lastIndex = i; const m = rx.exec(src); if (m) { hit = [k, m]; break; } }
    if (!hit) {
      if (src[i] === '"') fail('A text value is missing its closing double quote ("). Close it, for example "North".');
      if (src[i] === '[') fail('A column name is missing its closing bracket. Write it as table[column], for example sales[price_paid].');
      fail(`The character ${src[i]} can’t be used here. Check for a typing slip near “${src.slice(Math.max(0, i - 12), i + 12).trim()}”.`);
    }
    const [k, m] = hit; i += m[0].length;
    if (k === 'ws') continue;
    const v = k === 'num' ? +m[0] : k === 'str' ? m[1].replace(/""/g, '"') : k === 'tbl' ? m[1].replace(/''/g, "'") : k === 'col' ? m[1] : m[0];
    out.push({ k, v });
  }
  out.push({ k: 'end', v: '' }); return out;
}

// ---------- parser ----------
// Operator precedence follows learn.microsoft.com/dax/dax-operator-reference:
// ^, sign, * /, + -, &, comparisons (and IN), NOT, &&, ||.
function parse(src) {
  let T = [], p = 0;
  const peek = () => T[p], next = () => T[p++];
  const is = (k, v) => T[p].k === k && (v === undefined || String(T[p].v).toUpperCase() === v);
  const want = (v, msg) => { if (!is('op', v)) fail(msg); p++; };
  const near = () => T[p].k === 'end' ? 'at the end of the measure' : `near ${T[p].k === 'col' ? `[${T[p].v}]` : T[p].v}`;

  function expr() {
    if (is('id', 'VAR')) {
      const vars = [];
      while (is('id', 'VAR')) {
        next(); if (!is('id')) fail('VAR needs a name, for example VAR revenue = SUM(sales[price_paid]).');
        const n = next().v; want('=', `Put = after VAR ${n}, then the value.`); vars.push([n.toLowerCase(), expr()]);
      }
      if (!is('id', 'RETURN')) fail('A VAR block must end with RETURN and the result, for example RETURN DIVIDE(a, b).');
      next(); return { k: 'let', vars, body: expr() };
    }
    return or();
  }
  function or() { let l = and(); while (is('op', '||')) { next(); l = { k: 'bin', op: '||', l, r: and() }; } return l; }
  function and() { let l = not(); while (is('op', '&&')) { next(); l = { k: 'bin', op: '&&', l, r: not() }; } return l; }
  function not() { if (is('id', 'NOT') && !(T[p + 1].k === 'op' && T[p + 1].v === '(' && false)) { next(); return { k: 'not', e: not() }; } return cmp(); }
  function cmp() {
    const l = cat();
    if (is('op') && ['=', '==', '<>', '<', '>', '<=', '>='].includes(peek().v)) { const op = next().v; return { k: 'bin', op, l, r: cat() }; }
    if (is('id', 'IN')) {
      next(); want('{', 'IN needs a list in curly brackets, for example dealers[zone] IN {"North", "West"}.');
      const items = []; if (!is('op', '}')) do items.push(cat()); while (is('op', ',') && next());
      want('}', 'Close the IN list with }.'); return { k: 'in', l, items };
    }
    return l;
  }
  function cat() { let l = add(); while (is('op', '&')) { next(); l = { k: 'bin', op: '&', l, r: add() }; } return l; }
  function add() { let l = mul(); while (is('op', '+') || is('op', '-')) { const op = next().v; l = { k: 'bin', op, l, r: mul() }; } return l; }
  function mul() { let l = sign(); while (is('op', '*') || is('op', '/')) { const op = next().v; l = { k: 'bin', op, l, r: sign() }; } return l; }
  function sign() { if (is('op', '-') || is('op', '+')) { const op = next().v; const e = sign(); return op === '-' ? { k: 'neg', e } : e; } return pow(); }
  function pow() { const l = atom(); if (is('op', '^')) { next(); return { k: 'bin', op: '^', l, r: sign() }; } return l; }
  function atom() {
    const t = peek();
    if (t.k === 'num') { next(); return { k: 'lit', v: t.v }; }
    if (t.k === 'str') { next(); return { k: 'lit', v: t.v }; }
    if (t.k === 'op' && t.v === '(') { next(); const e = expr(); want(')', 'A bracket is not closed. Add the missing ).'); return e; }
    if (t.k === 'col') { next(); return { k: 'col', t: null, c: t.v }; }
    if (t.k === 'tbl' || t.k === 'id') {
      next();
      if (T[p].k === 'col') return { k: 'col', t: t.v, c: next().v };
      if (t.k === 'id' && is('op', '(')) {
        next(); const args = [];
        if (!is('op', ')')) do args.push(expr()); while (is('op', ',') && next());
        want(')', `${t.v.toUpperCase()}( is not closed. Check the commas and add the missing ).`);
        return { k: 'call', f: t.v.toUpperCase(), args };
      }
      if (t.k === 'tbl') return { k: 'table', t: t.v };
      const u = t.v.toUpperCase();
      if (u === 'TRUE' || u === 'FALSE') return { k: 'lit', v: u === 'TRUE' };
      return { k: 'name', n: t.v };       // a variable, or a table name used as an argument
    }
    fail(`Something is missing ${near()}. Check for a value or a function before it.`);
  }

  // "Name = expression" (also "Name := expression"). Names may contain spaces, or be written as [Name].
  const m = /^\s*(?:\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_ ]*?))\s*:?=(?!=)/.exec(src);
  if (!m) fail('Start with a name for the measure and an equals sign, for example Revenue = SUM(sales[price_paid]).');
  const name = (m[1] || m[2]).trim();
  T = lex(src.slice(m[0].length));
  if (T[0].k === 'end') fail(`Write the formula after “${name} =”, for example SUM(sales[price_paid]).`);
  const body = expr();
  if (!is('end')) fail(`The formula should end ${near()}. Remove the extra text, or join it to the formula with an operator.`);
  return { name, body };
}

// ---------- values ----------
// BLANK is null. Rules from learn.microsoft.com/dax/dax-syntax-reference (blank handling, "Handling blanks"):
// BLANK + 5 = 5, BLANK * 5 = BLANK, BLANK / BLANK = BLANK; in comparisons BLANK counts as 0 or "".
const isBlank = v => v === null || v === undefined;
const asNum = v => isBlank(v) ? 0 : typeof v === 'boolean' ? +v : typeof v === 'number' ? v : (Number.isFinite(+v) && String(v).trim() !== '' ? +v : fail(`The text “${v}” can’t be used in arithmetic. Use a number or a numeric column.`));
const truthy = v => isBlank(v) ? false : typeof v === 'string' ? fail('A text value was used as TRUE or FALSE. Compare it with = instead, for example dealers[zone] = "North".') : !!v;
function compare(op, a, b) {
  if (isBlank(a) && isBlank(b)) return op === '=' || op === '==' || op === '<=' || op === '>=';
  if (op === '==' && (isBlank(a) || isBlank(b))) return false;          // == is strict about BLANK
  let x = a, y = b;
  if (typeof a === 'string' || typeof b === 'string') { x = isBlank(a) ? '' : String(a).toLowerCase(); y = isBlank(b) ? '' : String(b).toLowerCase(); }
  else { x = asNum(a); y = asNum(b); }
  switch (op) { case '=': case '==': return x === y; case '<>': return x !== y; case '<': return x < y; case '>': return x > y; case '<=': return x <= y; default: return x >= y; }
}
function arith(op, a, b) {
  if (op === '&') return (isBlank(a) ? '' : String(a)) + (isBlank(b) ? '' : String(b));
  if (op === '+' || op === '-') { if (isBlank(a) && isBlank(b)) return null; return op === '+' ? asNum(a) + asNum(b) : asNum(a) - asNum(b); }
  if (op === '*') return isBlank(a) || isBlank(b) ? null : asNum(a) * asNum(b);
  if (op === '/') { if (isBlank(a) && isBlank(b)) return null; return asNum(a) / asNum(b); }   // 5 / 0 is Infinity; DIVIDE avoids that
  if (op === '^') return isBlank(a) && isBlank(b) ? null : asNum(a) ** asNum(b);
}

// ---------- filter context ----------
// A context is a list of { cols: Set('table.col'), sql } predicates, combined with AND.
const sqlLit = v => isBlank(v) ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : typeof v === 'boolean' ? (v ? '1' : '0') : `'${String(v).replace(/'/g, "''")}'`;
const tablesOf = cols => new Set([...cols].map(c => c.split('.')[0]));

function makeEngine(db) {
  const S = schemaOf(db);
  const tableName = t => {
    const s = S[String(t).toLowerCase()];
    if (!s) fail(`There’s no table called ${t}. The tables are ${list(Object.keys(S).map(k => S[k].name))}.`);
    return s.name;
  };
  const column = node => {
    if (!node.t) fail(`Write the table before the column, for example sales[${node.c}], so it’s clear which table [${node.c}] comes from.`);
    const t = tableName(node.t), s = S[t.toLowerCase()];
    const c = s.cols.find(x => x.toLowerCase() === node.c.toLowerCase());
    if (!c) fail(`${t} has no column called [${node.c}]. Its columns are ${list(s.cols)}.`);
    return { t, c, key: `${t}.${c}` };
  };
  const reach = t => FACTS.includes(t) ? new Set([t, 'dealers', 'models']) : new Set([t]);   // tables whose filters reach t

  // SELECT <agg> FROM base, joined to dealers and models when it is a fact table, under the current filters.
  function query(base, agg, ctx) {
    const ok = reach(base);
    const where = ctx.filters.filter(f => [...tablesOf(f.cols)].every(t => ok.has(t))).map(f => `(${f.sql})`);
    let from = `"${base}"`;
    if (FACTS.includes(base)) for (const [d, k] of Object.entries(KEYS)) from += ` LEFT JOIN "${d}" ON "${d}".${k} = "${base}".${k}`;
    const sql = `SELECT ${agg} FROM ${from}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
    const r = db.exec(sql); const v = r[0] ? r[0].values[0][0] : null;
    return v === undefined ? null : v;
  }

  const AGG = {   // column aggregations; each returns BLANK when no rows are left
    SUM: c => `SUM(${c})`,                          // learn.microsoft.com/dax/sum-function-dax
    AVERAGE: c => `AVG(${c})`,                      // learn.microsoft.com/dax/average-function-dax
    MIN: c => `MIN(${c})`,                          // learn.microsoft.com/dax/min-function-dax
    MAX: c => `MAX(${c})`,                          // learn.microsoft.com/dax/max-function-dax
    COUNT: c => `NULLIF(COUNT(${c}), 0)`,           // learn.microsoft.com/dax/count-function-dax (non-blank values)
    DISTINCTCOUNT: c => `NULLIF(COUNT(DISTINCT ${c}) + MAX(${c} IS NULL), 0)`   // learn.microsoft.com/dax/distinctcount-function-dax (BLANK counts as a value)
  };

  function colArg(node, f) {
    if (!node || node.k !== 'col') fail(`${f} needs one column, written table[column], for example ${f}(sales[price_paid]).`);
    return column(node);
  }
  function tableArg(node, f) {
    if (node && node.k === 'name') return tableName(node.n);
    if (node && node.k === 'table') return tableName(node.t);
    fail(`${f} needs a table name, for example ${f}(sales).`);
  }

  // A True/False filter for CALCULATE, compiled to SQL. Values that are not columns (numbers, text, variables)
  // are worked out in the context CALCULATE was called from.
  function filterSql(node, ctx, cols) {
    switch (node.k) {
      case 'bin':
        if (node.op === '&&' || node.op === '||') return `(${filterSql(node.l, ctx, cols)} ${node.op === '&&' ? 'AND' : 'OR'} ${filterSql(node.r, ctx, cols)})`;
        if (['=', '==', '<>', '<', '>', '<=', '>='].includes(node.op)) {
          const l = operand(node.l, ctx, cols), r = operand(node.r, ctx, cols);
          if (l.v === 'NULL' || r.v === 'NULL') {
            const x = l.v === 'NULL' ? r : l;
            if (node.op === '=' || node.op === '==') return `${x.v} IS NULL`;
            if (node.op === '<>') return `${x.v} IS NOT NULL`;
          }
          const nc = l.text || r.text ? ' COLLATE NOCASE' : '';                      // DAX compares text without case
          return `${l.v}${nc} ${node.op === '==' ? '=' : node.op} ${r.v}${nc}`;
        }
        break;
      case 'not': return `NOT (${filterSql(node.e, ctx, cols)})`;
      case 'in': {
        const l = operand(node.l, ctx, cols);
        const items = node.items.map(i => operand(i, ctx, cols));
        const nc = l.text || items.some(i => i.text) ? ' COLLATE NOCASE' : '';
        return items.length ? `${l.v}${nc} IN (${items.map(i => i.v).join(', ')})` : '0';
      }
      case 'call': if (node.f === 'NOT' && node.args.length === 1) return `NOT (${filterSql(node.args[0], ctx, cols)})`; break;
      case 'col': { const c = column(node); cols.add(c.key); return `"${c.t}".${c.c}`; }
    }
    return sqlLit(truthy(evaluate(node, ctx)));
  }
  function operand(node, ctx, cols) {
    if (node.k === 'col') { const c = column(node); cols.add(c.key); return { v: `"${c.t}".${c.c}`, text: false }; }
    const v = evaluate(node, ctx); return { v: sqlLit(v), text: typeof v === 'string' };
  }

  // CALCULATE(expression, filter, …): learn.microsoft.com/dax/calculate-function-dax
  // ALL and REMOVEFILTERS remove filters first; each True/False filter then replaces any existing filter on
  // the same columns. Filters given together in one CALCULATE are combined with AND.
  function calculate(args, ctx) {
    if (!args.length) fail('CALCULATE needs an expression first, for example CALCULATE(SUM(sales[price_paid]), dealers[zone] = "North").');
    let keep = ctx.filters.slice(); const add = [];
    for (const a of args.slice(1)) {
      if (a.k === 'call' && (a.f === 'ALL' || a.f === 'REMOVEFILTERS')) { keep = removeFilters(keep, a); continue; }
      if (a.k === 'call' && a.f === 'KEEPFILTERS') fail('KEEPFILTERS is not part of this course yet. Use a plain filter, for example dealers[zone] = "North".');
      const cols = new Set(); const sql = filterSql(a, ctx, cols);
      if (!cols.size) fail('Each CALCULATE filter needs a column, for example dealers[zone] = "North".');
      if (tablesOf(cols).size > 1) fail('One filter can only use columns from one table. Split it into separate filters, separated by commas.');
      add.push({ cols, sql });
    }
    const touched = new Set(add.flatMap(f => [...f.cols]));
    keep = keep.filter(f => ![...f.cols].some(c => touched.has(c)));
    return evaluate(args[0], { ...ctx, filters: [...keep, ...add] });
  }
  // ALL(table | table[column], …) and REMOVEFILTERS(…) as CALCULATE modifiers:
  // learn.microsoft.com/dax/all-function-dax, learn.microsoft.com/dax/removefilters-function-dax
  function removeFilters(filters, call) {
    if (!call.args.length) return call.f === 'REMOVEFILTERS' ? [] : fail('ALL needs a table or a column, for example ALL(dealers) or ALL(dealers[zone]).');
    const cols = new Set(), tables = new Set();
    for (const a of call.args) {
      if (a.k === 'col') cols.add(column(a).key);
      else tables.add(tableArg(a, call.f));
    }
    return filters.filter(f => ![...f.cols].some(c => cols.has(c) || tables.has(c.split('.')[0])));
  }

  function evaluate(node, ctx) {
    switch (node.k) {
      case 'lit': return node.v;
      case 'neg': { const v = evaluate(node.e, ctx); return isBlank(v) ? null : -asNum(v); }
      case 'not': return !truthy(evaluate(node.e, ctx));
      case 'bin': {
        if (node.op === '&&') { const a = evaluate(node.l, ctx); return truthy(a) && truthy(evaluate(node.r, ctx)); }
        if (node.op === '||') { const a = evaluate(node.l, ctx); return truthy(a) || truthy(evaluate(node.r, ctx)); }
        const a = evaluate(node.l, ctx), b = evaluate(node.r, ctx);
        return ['=', '==', '<>', '<', '>', '<=', '>='].includes(node.op) ? compare(node.op, a, b) : arith(node.op, a, b);
      }
      case 'in': { const a = evaluate(node.l, ctx); return node.items.some(i => compare('=', a, evaluate(i, ctx))); }
      case 'let': {   // VAR … RETURN: learn.microsoft.com/dax/var-dax. Each VAR is worked out once, where it is defined.
        const env = new Map(ctx.env);
        for (const [n, e] of node.vars) env.set(n, evaluate(e, { ...ctx, env }));
        return evaluate(node.body, { ...ctx, env });
      }
      case 'name': {
        const k = node.n.toLowerCase();
        if (ctx.env.has(k)) return ctx.env.get(k);
        if (S[k]) fail(`The table ${node.n} can’t be a measure’s result. Wrap it in a function such as COUNTROWS(${node.n}).`);
        if (node.n.includes('.')) { const [t, ...c] = node.n.split('.'); fail(`DAX writes columns as table[column]. Write ${t}[${c.join('.')}] instead of ${node.n}.`); }
        fail(`${node.n} is not a variable or a function. Check the spelling, or define it first with VAR ${node.n} = ….`);
      }
      case 'table': fail(`The table ${node.t} can’t be a measure’s result. Wrap it in a function such as COUNTROWS('${node.t}').`);
      case 'col': {
        if (!node.t) fail(`[${node.c}] on its own isn’t defined here. Measures can’t refer to other measures in this practice; write the formula in full, with columns as table[column].`);
        const c = column(node);
        fail(`A measure can’t use the column ${c.t}[${c.c}] on its own, because it has many rows. Wrap it in an aggregation such as SUM(${c.t}[${c.c}]).`);
      }
      case 'call': return call(node, ctx);
    }
    fail('This part of the formula couldn’t be read. Check it against the examples.');
  }

  function call({ f, args }, ctx) {
    const n = (lo, hi = lo) => { if (args.length < lo || args.length > hi) fail(`${f} takes ${lo === hi ? lo : `${lo} to ${hi}`} argument${hi === 1 ? '' : 's'}; it was given ${args.length}.`); };
    if (AGG[f]) {
      if ((f === 'MIN' || f === 'MAX') && args.length === 2) {   // MIN(a, b) / MAX(a, b) compare two values
        const a = evaluate(args[0], ctx), b = evaluate(args[1], ctx);
        if (isBlank(a)) return b; if (isBlank(b)) return a;
        return f === 'MIN' ? (compare('<=', a, b) ? a : b) : (compare('>=', a, b) ? a : b);
      }
      n(1); const c = colArg(args[0], f);
      return query(c.t, AGG[f](`"${c.t}".${c.c}`), ctx);
    }
    switch (f) {
      case 'COUNTROWS': { n(1); const t = tableArg(args[0], f); return query(t, 'NULLIF(COUNT(*), 0)', ctx); }   // learn.microsoft.com/dax/countrows-function-dax
      case 'DIVIDE': {   // learn.microsoft.com/dax/divide-function-dax: BLANK (or the alternate result) when the denominator is 0 or BLANK
        n(2, 3); const a = evaluate(args[0], ctx), b = evaluate(args[1], ctx);
        if (isBlank(b) || asNum(b) === 0) return args[2] ? evaluate(args[2], ctx) : null;
        return isBlank(a) ? null : asNum(a) / asNum(b);
      }
      case 'CALCULATE': return calculate(args, ctx);
      case 'IF': {   // learn.microsoft.com/dax/if-function-dax
        n(2, 3); return truthy(evaluate(args[0], ctx)) ? evaluate(args[1], ctx) : args[2] ? evaluate(args[2], ctx) : null;
      }
      case 'BLANK': n(0); return null;                       // learn.microsoft.com/dax/blank-function-dax
      case 'ISBLANK': n(1); return isBlank(evaluate(args[0], ctx));   // learn.microsoft.com/dax/isblank-function-dax
      case 'TRUE': n(0); return true;
      case 'FALSE': n(0); return false;
      case 'NOT': n(1); return !truthy(evaluate(args[0], ctx));
      case 'ALL': case 'REMOVEFILTERS':
        fail(`${f} changes filters, so it goes inside CALCULATE, for example CALCULATE(SUM(sales[price_paid]), ${f}(dealers)).`);
    }
    fail(`${f} isn’t available in this practice. You can use SUM, AVERAGE, MIN, MAX, COUNT, COUNTROWS, DISTINCTCOUNT, DIVIDE, CALCULATE, ALL, REMOVEFILTERS, IF and VAR … RETURN.`);
  }

  return { evaluate, column, S };
}

/** Evaluates a measure for each row of a visual grouped by groupBy (one or two table[column]), plus the grand total. */
export function runMeasure(db, text, groupBy = []) {
  const src = String(text || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");   // iPad smart quotes
  if (!src.trim()) fail('Write a measure first, for example Revenue = SUM(sales[price_paid]).');
  const { name, body } = parse(src);
  const E = makeEngine(db);
  const groups = groupBy.map(g => {
    const m = /^\s*'?([^'[]+)'?\s*\[([^\]]+)\]\s*$/.exec(g);
    if (!m) fail(`The visual’s grouping ${g} must be written as table[column].`);
    return E.column({ t: m[1].trim(), c: m[2] });
  });
  // the rows of the visual: existing combinations within a table, crossed across tables (as SUMMARIZECOLUMNS does)
  let combos = [[]];
  const byTable = {};
  for (const [i, g] of groups.entries()) (byTable[g.t] ||= []).push([i, g]);
  for (const [t, gs] of Object.entries(byTable)) {
    const r = db.exec(`SELECT DISTINCT ${gs.map(([, g]) => `"${t}".${g.c}`).join(', ')} FROM "${t}"`);
    const vals = r[0] ? r[0].values : [];
    const nextC = [];
    for (const c of combos) for (const v of vals) { const row = c.slice(); gs.forEach(([i], k) => { row[i] = v[k]; }); nextC.push(row); }
    combos = nextC;
  }
  const ctx0 = { filters: [], env: new Map() };
  const rows = [];
  if (groups.length) for (const combo of combos) {
    const filters = groups.map((g, i) => ({ cols: new Set([g.key]), sql: combo[i] === null ? `"${g.t}".${g.c} IS NULL` : `"${g.t}".${g.c} = ${sqlLit(combo[i])}` }));
    const v = E.evaluate(body, { ...ctx0, filters });
    if (!isBlank(v)) rows.push([...combo, v]);   // like Power BI, rows where the measure is BLANK are hidden
  }
  const cmpv = (a, b) => isBlank(a) ? -1 : isBlank(b) ? 1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  rows.sort((a, b) => { for (let i = 0; i < groups.length; i++) { const d = cmpv(a[i], b[i]); if (d) return d; } return 0; });
  const total = E.evaluate(body, ctx0);   // the total row is the measure with no visual filters, not a sum of the rows
  return { name, columns: [...groups.map(g => g.c), name], rows, total };
}

/** Rounds to 2 dp and turns BLANK into an empty string, for display and grading. */
export const cell = v => isBlank(v) ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : (v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : 'NaN')) : String(v);
