// DAX-style measures for SHIFT, compiled to SQL and run with sql.js on the practice database (pitstop.db).
// Power BI Desktop is Windows-only, so the app evaluates the course's subset of DAX itself.
// Each function follows its page on learn.microsoft.com/dax; behaviour notes sit beside each one.
//   runMeasure(db, 'Revenue = SUM(sales[price_paid])', ['dealers[zone]'])
//     -> { name, columns: ['zone', 'Revenue'], rows: [['East', 16724000], …], total: 203968000 }
// Model: sales, leads and service_jobs (facts) each link to dealers by dealer_id and to models by model_id.
// Filters on dealers or models flow to the facts (one-to-many, single direction); filters on one fact table
// do not reach another fact table or the dimensions.
// tools/check_measures.mjs runs this file in Node, so tools/build.py fails on a measure solution that doesn't run.

const FACTS = ['sales', 'leads', 'service_jobs'];
const KEYS = { dealers: 'dealer_id', models: 'model_id' };
const MAX_NEST = 64, MAX_DEPTH = 200;   // brackets and functions inside one another; levels in the whole formula
const TOO_DEEP = 'This measure is nested too deeply to work out. Split it into steps with VAR, for example VAR total = SUM(sales[price_paid]) RETURN DIVIDE(total, 100).';
const FUNCS = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTROWS', 'DISTINCTCOUNT', 'DIVIDE', 'CALCULATE', 'ALL', 'REMOVEFILTERS', 'IF', 'BLANK', 'ISBLANK', 'NOT', 'TRUE', 'FALSE',
  // DAX functions outside this practice, so a formula typed without a name isn't taken for an odd name
  'SUMX', 'AVERAGEX', 'COUNTX', 'MINX', 'MAXX', 'COUNTA', 'COUNTBLANK', 'FILTER', 'VALUES', 'RELATED', 'ALLEXCEPT', 'KEEPFILTERS', 'SELECTEDVALUE', 'SWITCH', 'AND', 'OR', 'ROUND', 'FORMAT'];
const CMP = ['=', '==', '<>', '<', '>', '<=', '>='];

export class DaxError extends Error {}
const fail = m => { throw new DaxError(m); };
const qi = s => `"${String(s).replace(/"/g, '""')}"`;   // a quoted SQL name

// ---------- schema (read once from the database) ----------
// Each table's columns, and which hold numbers: from the declared type, or from the data when none is declared.
const schemas = new WeakMap();
function schemaOf(db) {
  if (schemas.has(db)) return schemas.get(db);
  const s = {};
  for (const [t] of db.exec("SELECT name FROM sqlite_master WHERE type = 'table'")[0].values) {
    const info = db.exec(`PRAGMA table_info(${qi(t)})`)[0].values;   // rows of [cid, name, declared type, …]
    const isNum = ([, c, type]) => type ? /INT|REAL|FLOA|DOUB|NUM|DEC|BOOL/i.test(type)
      : ['integer', 'real'].includes(db.exec(`SELECT typeof(${qi(c)}) FROM ${qi(t)} WHERE ${qi(c)} IS NOT NULL LIMIT 1`)[0]?.values[0][0]);
    s[t.toLowerCase()] = { name: t, cols: info.map(r => r[1]), num: new Set(info.filter(isNum).map(r => r[1])) };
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
      const ch = src[i];
      if (ch === '"') fail('A text value is missing its closing double quote ("). Close it, for example "North".');
      if (ch === "'") fail('A table name is missing its closing single quote. Write it as \'sales\' or sales; text goes in double quotes, for example "North".');
      if (ch === '[') fail('A column name is missing its closing bracket. Write it as table[column], for example sales[price_paid].');
      if (ch === '!') fail(src[i + 1] === '=' ? 'DAX writes “not equal to” as <>. Change != to <>, for example dealers[zone] <> "North".'
        : 'DAX has no ! sign. Write <> for “not equal to”, or NOT(…) to turn TRUE into FALSE.');
      if (ch === ';') fail('Separate the parts of a function with commas, not semicolons. Change each ; to a comma, for example DIVIDE(1, 2).');
      fail(`The character ${ch} can’t be used here. Check for a typing slip near “${src.slice(Math.max(0, i - 12), i + 12).trim()}”.`);
    }
    const [k, m] = hit; i += m[0].length;
    if (k === 'ws') continue;
    const v = k === 'num' ? +m[0] : k === 'str' ? m[1].replace(/""/g, '"') : k === 'tbl' ? m[1].replace(/''/g, "'") : k === 'col' ? m[1] : m[0];
    out.push({ k, v });
  }
  out.push({ k: 'end', v: '' }); return out;
}

// ---------- the measure's name ----------
// "Name = expression" (also "Name := expression"). A name may contain letters, numbers, spaces and underscores;
// any other name goes in square brackets, as in [Revenue (Rs)] = SUM(sales[price_paid]).
function nameOf(src) {
  const m = /^\s*(?:\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_ ]*?))\s*:?=(?!=)/.exec(src);
  const name = m ? (m[1] || m[2]).trim() : '';
  const rest = m ? src.slice(m[0].length) : '';
  const varBlock = m && m[2] && /^VAR\s/i.test(name) && /\bRETURN\b/i.test(rest) && !/^\s*VAR\b/i.test(rest);   // "VAR x = 1 RETURN x" has no name; "Var share = VAR t = …" does
  if (name && !varBlock) return [name, m[0].length];
  const s = src.trim();
  if (/^VAR\b/i.test(s)) fail('Give the measure a name before VAR, for example Average price = VAR total = SUM(sales[price_paid]) RETURN DIVIDE(total, COUNTROWS(sales)).');
  if (/^[A-Za-z_][A-Za-z0-9_ ]*?\s*==/.test(s)) fail('Put a single = after the measure’s name, for example Revenue = SUM(sales[price_paid]).');
  const eq = s.search(/:?=/), before = eq > 0 ? s.slice(0, eq).trim() : '';
  const fn = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(before);
  if (before && !/[[\]"'{},]/.test(before) && !(fn && FUNCS.includes(fn[1].toUpperCase()))) {
    const rest = s.slice(eq).replace(/^:?=\s*/, ''), shown = rest.length > 40 ? `${rest.slice(0, 40)}…` : rest || 'SUM(sales[price_paid])';
    fail(`Put a name like “${before}” in square brackets: [${before}] = ${shown}. Without brackets, a name can use only letters, numbers, spaces and underscores, and starts with a letter.`);
  }
  fail('Start with a name for the measure and an equals sign, for example Revenue = SUM(sales[price_paid]).');
}

// ---------- parser ----------
// Operator precedence follows learn.microsoft.com/dax/dax-operator-reference:
// ^, sign, * /, + -, &, comparisons (and IN), NOT, &&, ||.
function parse(src) {
  const [name, at] = nameOf(src);
  const T = lex(src.slice(at)); let p = 0, nest = 0;
  if (T[0].k === 'end') fail(`Write the formula after “${name} =”, for example SUM(sales[price_paid]).`);
  const peek = () => T[p], next = () => T[p++];
  const is = (k, v) => T[p].k === k && (v === undefined || String(T[p].v).toUpperCase() === v);
  const near = () => T[p].k === 'end' ? 'at the end of the measure' : `near ${T[p].k === 'col' ? `[${T[p].v}]` : T[p].v}`;
  const stray = () => {   // AND and OR from other languages, explained before the general message
    if (!is('id', 'AND') && !is('id', 'OR')) return;
    const and = is('id', 'AND');
    fail(`DAX joins conditions with ${and ? '&&' : '||'}, not ${and ? 'AND' : 'OR'}. For example ${and ? 'sales[price_paid] > 500000 && sales[discount_inr] = 0' : 'dealers[zone] = "North" || dealers[zone] = "West"'}.`);
  };
  const want = (v, msg) => { if (!is('op', v)) { stray(); fail(msg); } p++; };
  const deeper = () => { if (++nest > MAX_NEST) fail(TOO_DEEP); };   // checked before the stack can run out

  function expr() {
    deeper(); let e;
    if (is('id', 'VAR')) {
      const vars = [];
      while (is('id', 'VAR')) {
        next(); if (!is('id')) fail('VAR needs a name, for example VAR revenue = SUM(sales[price_paid]).');
        const n = next().v; want('=', `Put = after VAR ${n}, then the value.`); vars.push([n.toLowerCase(), expr()]);
      }
      if (!is('id', 'RETURN')) { stray(); fail('A VAR block must end with RETURN and the result, for example RETURN DIVIDE(a, b).'); }
      next(); e = { k: 'let', vars, body: expr() };
    } else e = or();
    nest--; return e;
  }
  function or() { let l = and(); while (is('op', '||')) { next(); l = { k: 'bin', op: '||', l, r: and() }; } return l; }
  function and() { let l = not(); while (is('op', '&&')) { next(); l = { k: 'bin', op: '&&', l, r: not() }; } return l; }
  function not() { if (is('id', 'NOT')) { next(); deeper(); const e = not(); nest--; return { k: 'not', e }; } return cmp(); }
  function cmp() {
    const l = cat();
    if (is('op') && CMP.includes(peek().v)) { const op = next().v; return { k: 'bin', op, l, r: cat() }; }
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
  function sign() { if (is('op', '-') || is('op', '+')) { const op = next().v; deeper(); const e = sign(); nest--; return op === '-' ? { k: 'neg', e } : e; } return pow(); }
  function pow() { const l = atom(); if (is('op', '^')) { next(); deeper(); const r = sign(); nest--; return { k: 'bin', op: '^', l, r }; } return l; }
  function atom() {
    const t = peek();
    if (t.k === 'num' || t.k === 'str') { next(); return { k: 'lit', v: t.v }; }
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

  const body = expr();
  if (!is('end')) { stray(); fail(`The formula should end ${near()}. Remove the extra text, or join it to the formula with an operator.`); }
  if (depthOf(body) > MAX_DEPTH) fail(TOO_DEEP);   // long chains such as 1 + 1 + … build deep trees without deep parsing
  return { name, body };
}
// The deepest level of a parsed formula, counted without recursion so a very long formula can't overflow the stack.
function depthOf(root) {
  let max = 0; const todo = [[root, 1]];
  while (todo.length) {
    const [n, d] = todo.pop(); if (d > max) max = d;
    const kids = n.k === 'bin' ? [n.l, n.r] : n.k === 'neg' || n.k === 'not' ? [n.e] : n.k === 'in' ? [n.l, ...n.items]
      : n.k === 'call' ? n.args : n.k === 'let' ? [...n.vars.map(v => v[1]), n.body] : [];
    for (const c of kids) todo.push([c, d + 1]);
  }
  return max;
}

// ---------- values ----------
// BLANK is null. Rules from learn.microsoft.com/dax/dax-syntax-reference and learn.microsoft.com/dax/dax-operator-reference:
// BLANK + 5 = 5, BLANK * 5 = BLANK, BLANK / BLANK = BLANK. Every comparison except == treats BLANK as 0, "" or FALSE,
// so BLANK = 0 is TRUE and BLANK == 0 is FALSE. Text can't be compared with a number.
const isBlank = v => v === null || v === undefined;
const kind = v => isBlank(v) ? 'blank' : typeof v === 'string' ? 'text' : 'number';   // TRUE and FALSE count as 1 and 0
const show = v => typeof v === 'string' ? `“${v.length > 30 ? `${v.slice(0, 30)}…` : v}”` : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
const asNum = v => isBlank(v) ? 0 : typeof v === 'boolean' ? +v : typeof v === 'number' ? v : (Number.isFinite(+v) && String(v).trim() !== '' ? +v : fail(`The text “${v}” can’t be used in arithmetic. Use a number or a numeric column.`));
const truthy = v => isBlank(v) ? false : typeof v === 'string' ? fail('A text value was used as TRUE or FALSE. Compare it with = instead, for example dealers[zone] = "North".') : !!v;
const mixedValues = (a, b) => `DAX can’t compare text with a number, here ${show(a)} and ${show(b)}. Write both as numbers, without quotes, or both as text, in double quotes.`;
function compare(op, a, b) {
  if (op === '==' && (isBlank(a) || isBlank(b))) return isBlank(a) && isBlank(b);   // == is strict: BLANK equals only BLANK
  const ka = kind(a), kb = kind(b);
  if ((ka === 'text' && kb === 'number') || (ka === 'number' && kb === 'text')) fail(mixedValues(a, b));
  let x, y;
  if (ka === 'text' || kb === 'text') { x = isBlank(a) ? '' : a.toLowerCase(); y = isBlank(b) ? '' : b.toLowerCase(); }   // DAX compares text without case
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
const sqlLit = v => isBlank(v) ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : Number.isNaN(v) ? 'NULL' : v > 0 ? '9e999' : '-9e999') : typeof v === 'boolean' ? (v ? '1' : '0') : `'${String(v).replace(/'/g, "''")}'`;
const tablesOf = cols => new Set([...cols].map(c => c.split('.')[0]));
// The expanded table (learn.microsoft.com/dax/all-function-dax): a fact table carries the columns of the tables it
// links to. So filters on dealers and models reach the facts, and ALL(sales) or REMOVEFILTERS(sales) clears them too.
const expanded = t => FACTS.includes(t) ? [t, ...Object.keys(KEYS)] : [t];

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
    return { t, c, key: `${t}.${c}`, num: s.num.has(c), sql: `${qi(t)}.${qi(c)}`, name: `${t}[${c}]` };
  };
  const sample = c => { const r = db.exec(`SELECT ${c.sql} FROM ${qi(c.t)} WHERE ${c.sql} IS NOT NULL LIMIT 1`); return r[0] ? r[0].values[0][0] : ''; };
  const numberCols = t => {   // columns worth adding up, for the hint when SUM or AVERAGE is given text
    const s = S[t.toLowerCase()];
    const own = s.cols.filter(c => s.num.has(c) && !/(^|_)id$/i.test(c)).map(c => `${s.name}[${c}]`);
    return [...new Set([...own, 'sales[price_paid]'])].slice(0, 2).join(' or ');
  };

  // SELECT <agg> FROM base, joined to dealers and models when it is a fact table, under the filters that reach it.
  function query(base, agg, ctx) {
    const ok = new Set(expanded(base));
    const where = ctx.filters.filter(f => [...tablesOf(f.cols)].every(t => ok.has(t))).map(f => `(${f.sql})`);
    let from = qi(base);
    if (FACTS.includes(base)) for (const [d, k] of Object.entries(KEYS)) from += ` LEFT JOIN ${qi(d)} ON ${qi(d)}.${qi(k)} = ${qi(base)}.${qi(k)}`;
    let r;
    try { r = db.exec(`SELECT ${agg} FROM ${from}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`); }
    catch (e) {
      fail(/too large|too many|depth/i.test(e.message) ? 'This measure is too long for the practice database to work out. Split it into steps with VAR, or list values with IN, for example dealers[zone] IN {"North", "West"}.'
        : `The practice database couldn’t work this measure out (${e.message}). Check it against the examples.`);
    }
    const v = r[0] ? r[0].values[0][0] : null;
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

  // A True/False filter for CALCULATE, compiled to SQL that is never NULL, so NOT and <> behave as in DAX.
  // Values that are not columns (numbers, text, variables) are worked out in the context CALCULATE was called from.
  function filterSql(node, ctx, cols) {
    switch (node.k) {
      case 'bin':
        if (node.op === '&&' || node.op === '||') return `(${filterSql(node.l, ctx, cols)} ${node.op === '&&' ? 'AND' : 'OR'} ${filterSql(node.r, ctx, cols)})`;
        if (CMP.includes(node.op)) return compareSql(node.op, operand(node.l, ctx, cols), operand(node.r, ctx, cols));
        break;
      case 'not': return `NOT (${filterSql(node.e, ctx, cols)})`;
      case 'in': return inSql(operand(node.l, ctx, cols), node.items.map(i => operand(i, ctx, cols)));
      case 'call':
        if (node.f === 'NOT' && node.args.length === 1) return `NOT (${filterSql(node.args[0], ctx, cols)})`;
        if (node.f === 'ISBLANK' && node.args.length === 1 && node.args[0].k === 'col') return `(${operand(node.args[0], ctx, cols).sql} IS NULL)`;   // learn.microsoft.com/dax/isblank-function-dax
        break;
      case 'col': {
        const o = operand(node, ctx, cols);
        if (o.type === 'text') fail(`${o.name} holds text, so it can’t be TRUE or FALSE on its own. Compare it with a value, for example ${o.name} = "${sample(o.col)}".`);
        return `COALESCE(${o.sql}, 0) <> 0`;
      }
    }
    return sqlLit(truthy(evaluate(node, ctx)));
  }
  function operand(node, ctx, cols) {
    if (node.k === 'col') { const c = column(node); cols.add(c.key); return { col: c, sql: c.sql, type: c.num ? 'number' : 'text', name: c.name }; }
    const v = evaluate(node, ctx); return { v, sql: sqlLit(v), type: kind(v) };
  }
  // The kind of a comparison (text or number), or an error that says how to make the two sides match.
  function kindOf(l, r, op) {
    const kinds = [l.type, r.type].filter(k => k !== 'blank');
    if (!(kinds.includes('text') && kinds.includes('number'))) return kinds[0] || 'number';
    const col = l.col ? l : r.col ? r : null, other = col === l ? r : l;
    if (!col) fail(mixedValues(l.v, r.v));
    if (other.col) fail(`${l.name} and ${r.name} hold different kinds of values, text and numbers, so they can’t be compared. Compare columns of the same kind.`);
    if (col.type === 'text') fail(`${col.name} holds text, so compare it with text in double quotes, for example ${col.name} = "${sample(col.col)}".`);
    const n = String(other.v).trim() !== '' && Number.isFinite(+other.v) ? +other.v : sample(col.col);
    fail(`${col.name} holds numbers, so compare it with a number without quotes, for example ${col.name} ${CMP.includes(op) && op !== '==' ? op : '='} ${n}.`);
  }
  // == is strict; every other comparison treats BLANK as 0 or "" (see compare above).
  function compareSql(op, l, r) {
    const text = kindOf(l, r, op) === 'text', nc = text ? ' COLLATE NOCASE' : '';   // DAX compares text without case
    if (op === '==') return `${l.sql}${nc} IS ${r.sql}${nc}`;
    const z = text ? "''" : '0', side = o => o.col ? `COALESCE(${o.sql}, ${z})` : o.type === 'blank' ? z : o.sql;
    return `COALESCE(${side(l)}${nc} ${op} ${side(r)}${nc}, 0)`;
  }
  // IN is strict like ==, so BLANK in the list matches only BLANK: learn.microsoft.com/dax/containsrow-function-dax
  function inSql(l, items) {
    for (const i of items) kindOf(l, i, 'IN');
    const text = [l, ...items].map(o => o.type).find(k => k !== 'blank') === 'text', nc = text ? ' COLLATE NOCASE' : '';
    const vals = items.filter(i => i.type !== 'blank'), parts = [];
    if (vals.length) parts.push(`COALESCE(${l.sql}${nc} IN (${vals.map(i => i.sql).join(', ')}), 0)`);
    if (vals.length < items.length) parts.push(`${l.sql} IS NULL`);
    return parts.length ? `(${parts.join(' OR ')})` : '0';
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
  // ALL(table | table[column], …) and REMOVEFILTERS(…) as CALCULATE modifiers; with no argument they clear every filter.
  // learn.microsoft.com/dax/all-function-dax, learn.microsoft.com/dax/removefilters-function-dax
  function removeFilters(filters, call) {
    if (!call.args.length) return [];
    const cols = new Set(), tables = new Set();
    for (const a of call.args) {
      if (a.k === 'col') cols.add(column(a).key);
      else for (const t of expanded(tableArg(a, call.f))) tables.add(t);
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
        return CMP.includes(node.op) ? compare(node.op, a, b) : arith(node.op, a, b);
      }
      case 'in': { const a = evaluate(node.l, ctx); return node.items.some(i => compare('==', a, evaluate(i, ctx))); }   // strict, as CONTAINSROW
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
      case 'table':
        if (!S[node.t.toLowerCase()]) fail(`'${node.t}' is in single quotes, which DAX keeps for table names. Put text in double quotes, for example "${node.t}".`);
        fail(`The table ${node.t} can’t be a measure’s result. Wrap it in a function such as COUNTROWS('${node.t}').`);
      case 'col': {
        if (!node.t) fail(`[${node.c}] on its own isn’t defined here. Measures can’t refer to other measures in this practice; write the formula in full, with columns as table[column].`);
        const c = column(node);
        fail(`A measure can’t use the column ${c.name} on its own, because it has many rows. Wrap it in an aggregation such as SUM(${c.name}).`);
      }
      case 'call': return call(node, ctx);
    }
    fail('This part of the formula couldn’t be read. Check it against the examples.');
  }

  function call({ f, args }, ctx) {
    const n = (lo, hi = lo) => { if (args.length < lo || args.length > hi) fail(`${f} takes ${lo === hi ? lo : hi === lo + 1 ? `${lo} or ${hi}` : `${lo} to ${hi}`} argument${hi === 1 ? '' : 's'}; it was given ${args.length}.`); };
    if (AGG[f]) {
      if ((f === 'MIN' || f === 'MAX') && args.length !== 1) {   // MIN(a, b) and MAX(a, b): BLANK counts as 0, so MIN(1, BLANK()) is 0
        n(1, 2);
        let a = evaluate(args[0], ctx), b = evaluate(args[1], ctx);
        if (isBlank(a) && isBlank(b)) return null;
        if (isBlank(a)) a = typeof b === 'string' ? '' : 0;
        if (isBlank(b)) b = typeof a === 'string' ? '' : 0;
        return f === 'MIN' ? (compare('<=', a, b) ? a : b) : (compare('>=', a, b) ? a : b);
      }
      n(1); const c = colArg(args[0], f);
      if ((f === 'SUM' || f === 'AVERAGE') && !c.num) fail(`${f} needs a column of numbers, and ${c.name} holds text. Pick a number column such as ${numberCols(c.t)}.`);
      return query(c.t, AGG[f](c.sql), ctx);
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
  try { return measure(db, text, groupBy); }
  catch (e) {   // the limits in parse() stop deep formulas first; this is the backstop for any other stack overflow
    if (!(e instanceof DaxError) && /call stack|recursion/i.test(String(e && e.message))) throw new DaxError(TOO_DEEP);
    throw e;
  }
}
function measure(db, text, groupBy) {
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
    const r = db.exec(`SELECT DISTINCT ${gs.map(([, g]) => g.sql).join(', ')} FROM ${qi(t)}`);
    const vals = r[0] ? r[0].values : [];
    const nextC = [];
    for (const c of combos) for (const v of vals) { const row = c.slice(); gs.forEach(([i], k) => { row[i] = v[k]; }); nextC.push(row); }
    combos = nextC;
  }
  const ctx0 = { filters: [], env: new Map() };
  const rows = [];
  if (groups.length) for (const combo of combos) {
    const filters = groups.map((g, i) => ({ cols: new Set([g.key]), sql: combo[i] === null ? `${g.sql} IS NULL` : `${g.sql} = ${sqlLit(combo[i])}` }));
    const v = E.evaluate(body, { ...ctx0, filters });
    if (!isBlank(v)) rows.push([...combo, v]);   // like Power BI, rows where the measure is BLANK are hidden
  }
  const cmpv = (a, b) => isBlank(a) ? -1 : isBlank(b) ? 1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));
  rows.sort((a, b) => { for (let i = 0; i < groups.length; i++) { const d = cmpv(a[i], b[i]); if (d) return d; } return 0; });
  const total = E.evaluate(body, ctx0);   // the total row is the measure with no visual filters, not a sum of the rows
  return { name, columns: [...groups.map(g => g.c), name], rows, total };
}

/** Rounds to 2 dp and turns BLANK into an empty string, for display and grading. */
// Two measure results match when their numbers agree to about 9 significant figures, so a rate such as 0.01495 is
// never accepted as 0.01473, while the last-digit noise of a different but equivalent formula is ignored.
export const same = (x, y) => typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
  ? Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y)) : cell(x) === cell(y);
export const cell = v => isBlank(v) ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : (v > 0 ? 'Infinity' : v < 0 ? '-Infinity' : 'NaN')) : String(v);
