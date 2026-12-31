// SHIFT formula engine: a small Excel-compatible evaluator for practice sheets.
// A1 references and ranges, Excel operator precedence (negation, %, ^, * /, + -, &, comparisons) and the functions in FN.
// Behaviour follows Microsoft's documented function pages; the unit tests cite each page they take a value from.
// Limits follow Excel's specifications: 8,192 characters a formula, 64 levels of nesting, columns A to XFD and rows 1 to 1,048,576.

export class FErr { constructor(code) { this.code = code; } toString() { return this.code; } }
export class SyntaxErr extends Error {}
export const isErr = v => v instanceof FErr;
const E = { div0: new FErr('#DIV/0!'), na: new FErr('#N/A'), value: new FErr('#VALUE!'), ref: new FErr('#REF!'), name: new FErr('#NAME?'), num: new FErr('#NUM!') };
const ERRS = ['#DIV/0!', '#N/A', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#NULL!'];
class Rng { constructor(rows) { this.rows = rows; } get h() { return this.rows.length; } get w() { return this.rows[0] ? this.rows[0].length : 0; } flat() { return this.rows.flat(); } }

// ---------- tokens and parser
const RE = {
  ws: /\s+/y, str: /"((?:[^"]|"")*)"/y, curly: /["“”„‟]([^"“”„‟]*)["“”„‟]/y, err: /#(DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!)/iy,
  ref: /(\$?[A-Za-z]{1,3}\$?\d+)(?::(\$?[A-Za-z]{1,3}\$?\d+))?(?![A-Za-z0-9_(.])/y,
  num: /(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/y, name: /[A-Za-z_][A-Za-z0-9_.]*/y, op: /<=|>=|<>|[-+*/^&%=<>(),]/y
};
function tokenize(src) {
  const out = []; let i = 0, m;
  const at = re => { re.lastIndex = i; const r = re.exec(src); if (r) i = re.lastIndex; return r; };
  while (i < src.length) {
    if (at(RE.ws)) continue;
    if ((m = at(RE.str))) out.push({ k: 'str', v: m[1].replace(/""/g, '"') });
    else if ((m = at(RE.curly))) out.push({ k: 'str', v: m[1] });   // “text” typed with curly quotes, as phone keyboards do: Excel on a phone accepts these too
    else if ((m = at(RE.err))) out.push({ k: 'err', v: m[0].toUpperCase() });
    else if ((m = at(RE.ref))) out.push(okCell(m[1]) && (!m[2] || okCell(m[2])) ? { k: 'ref', a: m[1], b: m[2] } : { k: 'name', v: m[0].toUpperCase() });   // ZZZ1 is past column XFD, so Excel reads it as a name
    else if ((m = at(RE.num))) { const v = parseFloat(m[0]); if (!Number.isFinite(v)) throw new SyntaxErr(`The number ${m[0]} is too large: Excel stops at about 1E+308. Use a smaller number.`); out.push({ k: 'num', v }); }
    else if ((m = at(RE.name))) out.push({ k: 'name', v: m[0].toUpperCase() });
    else if ((m = at(RE.op))) out.push({ k: 'op', v: m[0] });
    else if (src[i] === '"') throw new SyntaxErr('A text value is missing its closing quote mark. Put " at the end of the text.');
    else if (src[i] === '{' || src[i] === '}') throw new SyntaxErr('Array constants such as {1,2,3} aren’t supported on this practice sheet yet. Use the cells in the grid instead, with a range such as A2:A5.');
    else if (src[i] === ':') throw new SyntaxErr('A range needs a cell at each end, such as C2:C5. Whole columns or rows such as C:C or 2:2 aren’t supported on this practice sheet.');
    else if (src[i] === '!' || (src[i] === "'" && /^'[^']*'!/.test(src.slice(i)))) throw new SyntaxErr('Everything here is on one sheet, so leave out the sheet name and the !: write C2:C5 instead of Sheet1!C2:C5.');
    else throw new SyntaxErr(`The character ${src[i]} can't be used here. Remove it, or put text inside quote marks.`);
  }
  return out;
}
const cellOf = s => { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(s); let c = 0; for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64; return { r: +m[2] - 1, c: c - 1 }; };
const okCell = s => { const { r, c } = cellOf(s); return r >= 0 && r < 1048576 && c < 16384; };   // A1 to XFD1048576
const MAX_LEN = 8192, MAX_DEPTH = 64;
const TOO_LONG = 'This formula is longer than 8,192 characters, the most Excel allows. Make it shorter.';
const TOO_DEEP = 'This formula puts brackets or functions inside each other more than 64 levels deep, the most Excel allows. Remove brackets you don’t need, or nest fewer functions.';

export function parse(src) {
  if (src.length > MAX_LEN) throw new SyntaxErr(TOO_LONG);
  const t = tokenize(src); let p = 0, depth = 0;
  const isOp = v => t[p] && t[p].k === 'op' && t[p].v === v;
  const expect = (v, msg) => { if (!isOp(v)) throw new SyntaxErr(msg); p++; };
  const nest = () => { if (++depth > MAX_DEPTH) throw new SyntaxErr(TOO_DEEP); };
  const rng = k => k.a + (k.b ? ':' + k.b : '');
  const gap = () => {   // the next token starts a new value with nothing joining it to the one before
    const a = t[p - 1], b = t[p];
    if (a && a.k === 'ref' && b.k === 'ref') return `A space between two ranges asks Excel for the cells they share, which this practice sheet doesn’t support. To use both, put a comma between them: ${rng(a)}, ${rng(b)}.`;
    return 'Two values sit next to each other with nothing between them. Add an operator such as + or a comma.';
  };
  const joined = () => { if (t[p] && t[p].k !== 'op') throw new SyntaxErr(gap()); };
  const bin = (next, ops) => () => { let a = next(); while (t[p] && t[p].k === 'op' && ops.includes(t[p].v)) { const op = t[p++].v; a = { t: 'bin', op, a, b: next() }; } return a; };
  const unary = () => { let n = 0; while (isOp('-') || isOp('+')) if (t[p++].v === '-') n++; const a = primary(); return n ? { t: 'neg', a, n } : a; };   // =--A2 still turns text into a number
  const pct = () => { const a = unary(); let n = 0; while (isOp('%')) { p++; n++; } return n ? { t: 'pct', a, n } : a; };
  const power = bin(pct, ['^']), mul = bin(power, ['*', '/']), add = bin(mul, ['+', '-']), cat = bin(add, ['&']);
  const cmp = bin(cat, ['=', '<>', '<', '>', '<=', '>=']);
  function primary() {
    const k = t[p++];
    if (!k) throw new SyntaxErr('The formula ends too early. Check that nothing is missing after an operator or a comma.');
    if (k.k === 'num' || k.k === 'str') return { t: k.k, v: k.v };
    if (k.k === 'err') return { t: 'err', v: k.v };
    if (k.k === 'ref') return k.b ? { t: 'range', a: cellOf(k.a), b: cellOf(k.b) } : { t: 'ref', ...cellOf(k.a) };
    if (k.k === 'name') {
      if (isOp('(')) {
        p++; nest(); const args = [];
        if (!isOp(')')) for (;;) { args.push(isOp(',') || isOp(')') ? { t: 'blank' } : cmp()); joined(); if (isOp(',')) { p++; continue; } break; }
        expect(')', `A bracket is missing. Close ${k.v}( with ) after its last argument.`); depth--;
        const name = k.v.replace(/^_XLFN\./, ''); shape(name, args);
        if (!FN[name] && !LAZY[name] && NOT_YET.has(name)) throw new SyntaxErr(`${name} works in Excel, but this practice sheet doesn’t have it yet. ${ALT[name] || 'Use one of the functions from this lesson instead.'}`);
        return { t: 'fn', name, args };
      }
      if (k.v === 'TRUE' || k.v === 'FALSE') return { t: 'bool', v: k.v === 'TRUE' };
      return { t: 'name', v: k.v };
    }
    if (k.v === '(') { nest(); const e = cmp(); joined(); expect(')', 'A bracket is missing. Every ( needs a matching ).'); depth--; return e; }
    throw new SyntaxErr(`The formula has ${k.v} where a value or a cell was expected. Check the operators around it.`);
  }
  const ast = cmp();
  if (p < t.length) throw new SyntaxErr(isOp(')') ? 'There is a ) without a matching (. Remove it or add the missing (.' : gap());
  return ast;
}

// ---------- values
const r15 = n => Number(n.toPrecision(15));
function num(v) {
  if (isErr(v)) return v; if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim().replace(/,/g, ''); const pc = s.endsWith('%'); const b = pc ? s.slice(0, -1) : s;
  const f = Number(b); return b !== '' && Number.isFinite(f) ? (pc ? f / 100 : f) : E.value;
}
function bool(v) {
  if (isErr(v) || typeof v === 'boolean') return v; if (v === null || v === undefined) return false;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).toUpperCase(); return s === 'TRUE' ? true : s === 'FALSE' ? false : E.value;
}
// a number as text: `sig` significant digits; scientific notation (sciSig digits) from 10^big up and below 10^-9
function digits(n, sig, big, sciSig) {
  if (n === 0) return '0';
  const sign = n < 0 ? '-' : '';
  const [m, e] = Math.abs(n).toExponential(sig - 1).split('e'); const x = +e;
  if (x >= big || x < -9) {
    const [m2, e2] = Math.abs(n).toExponential(sciSig - 1).split('e'); const x2 = +e2;
    return sign + m2.replace(/\.?0+$/, '') + 'E' + (x2 < 0 ? '-' : '+') + String(Math.abs(x2)).padStart(2, '0');
  }
  const ds = m.replace('.', '').replace(/0+$/, '');
  const ip = x >= 0 ? ds.slice(0, x + 1).padEnd(x + 1, '0') : '0', fp = x >= 0 ? ds.slice(x + 1) : '0'.repeat(-x - 1) + ds;
  return sign + ip + (fp ? '.' + fp : '');
}
const general = n => digits(n, 10, 11, 6);                // what a cell in General format shows, such as 0.3333333333 or 1.23457E+11
const text15 = n => digits(n, 15, 15, 15);                // what & and the text functions make of a number, such as 0.333333333333333
const txt = v => v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? text15(v) : String(v);
const sc = v => v instanceof Rng ? (v.h === 1 && v.w === 1 ? v.rows[0][0] : E.value) : v;
/** What a cell shows for a value: Excel's General format, TRUE/FALSE, or the error code. */
export const show = v => isErr(v) ? v.code : typeof v === 'number' ? general(v) : txt(v);
/** A number, TRUE/FALSE or text the way Excel turns it into text (numbers keep up to 15 significant digits). */
export const asText = v => isErr(v) ? v.code : txt(v);
function cmpv(a, b) {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  const rk = v => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
  if (rk(a) !== rk(b)) return rk(a) - rk(b);
  if (typeof a === 'number') { a = r15(a); b = r15(b); } else if (typeof a === 'string') { a = a.toLowerCase(); b = b.toLowerCase(); } else { a = +a; b = +b; }
  return a < b ? -1 : a > b ? 1 : 0;
}
function binop(op, a, b) {
  if (isErr(a)) return a; if (isErr(b)) return b;
  if (op === '&') return txt(a) + txt(b);
  if (op.length === 2 || '=<>'.includes(op)) { const c = cmpv(a, b); return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op]; }
  const x = num(a), y = num(b); if (isErr(x)) return x; if (isErr(y)) return y;
  const fin = r => Number.isFinite(r) ? r : E.num;   // past about 1E+308 Excel gives #NUM!
  if (op === '+') return fin(x + y); if (op === '-') return fin(x - y); if (op === '*') return fin(x * y);
  if (op === '/') return y === 0 ? E.div0 : fin(x / y);
  if (x === 0 && y === 0) return E.num; const r = x ** y; return Number.isFinite(r) ? r : E.num;
}

// ---------- evaluation
function sheetOf(grid, loops) {
  const memo = new Map(), busy = new Set();
  const get = (r, c) => {
    const k = r + ',' + c; if (loops.has(k)) return 0;   // Excel shows 0 in a cell caught in a circular reference
    const raw = grid[r] ? grid[r][c] : undefined;
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'string' && ERRS.includes(raw.toUpperCase())) return new FErr(raw.toUpperCase());
    if (typeof raw === 'string' && raw.startsWith('=')) {
      if (memo.has(k)) return memo.get(k); if (busy.has(k)) return 0;
      busy.add(k); let v; try { v = sc(ev(parse(raw.slice(1)), { get, vars: {} })); if (v === null) v = 0; } catch { v = E.value; }
      busy.delete(k); memo.set(k, v); return v;
    }
    return raw;
  };
  return get;
}
// Circular references come from the references a formula contains, as in Excel, so a reference to its own cell
// counts even inside an IF branch that isn't taken. Nodes are the grid's formula cells plus the cell being worked out.
const covers = (n, r, c) => n.t === 'ref' ? n.r === r && n.c === c
  : Math.min(n.a.r, n.b.r) <= r && r <= Math.max(n.a.r, n.b.r) && Math.min(n.a.c, n.b.c) <= c && c <= Math.max(n.a.c, n.b.c);
function refNodes(ast) {
  const out = [], walk = n => { if (!n || typeof n !== 'object') return; if (n.t === 'ref' || n.t === 'range') out.push(n); for (const k of ['a', 'b']) if (n[k] && n[k].t) walk(n[k]); (n.args || []).forEach(walk); };
  walk(ast); return out;
}
function graph(grid, at, ast) {
  const nodes = new Map();
  grid.forEach((row, r) => (row || []).forEach((raw, c) => {
    if (typeof raw !== 'string' || !raw.startsWith('=')) return;
    let refs = []; try { refs = refNodes(parse(raw.slice(1))); } catch { }   // a formula Excel would refuse shows #VALUE!, and tools/build.py reports it
    nodes.set(r + ',' + c, { k: r + ',' + c, r, c, refs });
  }));
  if (at) nodes.set(at.r + ',' + at.c, { k: at.r + ',' + at.c, r: at.r, c: at.c, refs: refNodes(ast) });
  const all = [...nodes.values()];
  for (const n of all) n.next = all.filter(m => n.refs.some(x => covers(x, m.r, m.c)));
  return nodes;
}
function loopsOf(nodes) {   // Tarjan's strongly connected components: every cell that can reach itself
  const loops = new Set(), idx = new Map(), low = new Map(), stack = [], on = new Set(); let i = 0;
  const visit = n => {
    idx.set(n.k, i); low.set(n.k, i); i++; stack.push(n); on.add(n.k);
    for (const m of n.next) {
      if (!idx.has(m.k)) { visit(m); low.set(n.k, Math.min(low.get(n.k), low.get(m.k))); }
      else if (on.has(m.k)) low.set(n.k, Math.min(low.get(n.k), idx.get(m.k)));
    }
    if (low.get(n.k) === idx.get(n.k)) {
      const part = []; let m; do { m = stack.pop(); on.delete(m.k); part.push(m); } while (m !== n);
      if (part.length > 1 || n.next.includes(n)) part.forEach(x => loops.add(x.k));
    }
  };
  for (const n of nodes.values()) if (!idx.has(n.k)) visit(n);
  return loops;
}
const nameOf = (r, c) => colName(c) + (r + 1);
const rangeName = n => n.t === 'ref' ? nameOf(n.r, n.c) : `${nameOf(n.a.r, n.a.c)}:${nameOf(n.b.r, n.b.c)}`;
// what to say when the formula in `at` uses its own cell: which reference does it, and how to change it
function loopHelp(nodes, at) {
  const me = nodes.get(at.r + ',' + at.c), here = nameOf(at.r, at.c);
  const hit = me.refs.find(n => covers(n, at.r, at.c));
  const lead = `Circular reference: this formula uses its own cell, ${here}`, tail = 'Excel can’t work that out, so it shows 0.';
  if (hit && hit.t === 'ref') return `${lead}. ${tail} Take ${here} out of the formula.`;
  if (hit) {
    const r1 = Math.min(hit.a.r, hit.b.r), r2 = Math.max(hit.a.r, hit.b.r), c1 = Math.min(hit.a.c, hit.b.c), c2 = Math.max(hit.a.c, hit.b.c);
    let fix = `Change the range ${rangeName(hit)} so it leaves out ${here}.`;
    if (c1 === c2 && r1 < r2 && at.r === r2) fix = `End the range at ${nameOf(r2 - 1, c1)} instead: ${nameOf(r1, c1)}:${nameOf(r2 - 1, c1)}.`;
    else if (c1 === c2 && r1 < r2 && at.r === r1) fix = `Start the range at ${nameOf(r1 + 1, c1)} instead: ${nameOf(r1 + 1, c1)}:${nameOf(r2, c1)}.`;
    else if (r1 === r2 && c1 < c2 && at.c === c2) fix = `End the range at ${nameOf(r1, c2 - 1)} instead: ${nameOf(r1, c1)}:${nameOf(r1, c2 - 1)}.`;
    else if (r1 === r2 && c1 < c2 && at.c === c1) fix = `Start the range at ${nameOf(r1, c1 + 1)} instead: ${nameOf(r1, c1 + 1)}:${nameOf(r1, c2)}.`;
    else if (r1 === r2 && c1 === c2) fix = `Take ${here} out of the formula.`;
    return `${lead}, inside the range ${rangeName(hit)}. ${tail} ${fix}`;
  }
  // through other cells: the shortest path from this cell back to itself
  const seen = new Map([[me.k, null]]), queue = [me];
  let end = null;
  while (queue.length && !end) { const n = queue.shift(); for (const m of n.next) { if (m === me) { end = n; break; } if (!seen.has(m.k)) { seen.set(m.k, n); queue.push(m); } } }
  const path = []; for (let n = end; n && n !== me; n = seen.get(n.k)) path.unshift(nameOf(n.r, n.c));
  const first = path[0] || 'a cell';
  return `Circular reference: this formula uses ${first}, and ${first} ${path.length > 1 ? `leads through ${path.slice(1).join(', ')} back to` : 'uses'} ${here}, the cell this formula is in. ${tail} Leave ${first} out of the formula.`;
}
function ev(n, x) {
  switch (n.t) {
    case 'num': case 'str': case 'bool': return n.v;
    case 'err': return new FErr(n.v);
    case 'blank': return null;
    case 'ref': return x.get(n.r, n.c);
    case 'range': {
      const r1 = Math.min(n.a.r, n.b.r), r2 = Math.max(n.a.r, n.b.r), c1 = Math.min(n.a.c, n.b.c), c2 = Math.max(n.a.c, n.b.c);
      if ((r2 - r1 + 1) * (c2 - c1 + 1) > 20000) throw new SyntaxErr('That range is too large for this practice sheet. Use cells inside the grid.');
      const rows = []; for (let r = r1; r <= r2; r++) { const row = []; for (let c = c1; c <= c2; c++) row.push(x.get(r, c)); rows.push(row); }
      return new Rng(rows);
    }
    case 'name': return n.v in x.vars ? x.vars[n.v] : E.name;
    case 'neg': { const v = num(sc(ev(n.a, x))); return isErr(v) ? v : n.n % 2 ? -v : v; }
    case 'pct': { let v = num(sc(ev(n.a, x))); if (isErr(v)) return v; for (let k = 0; k < n.n; k++) v /= 100; return v; }
    case 'bin': return binop(n.op, sc(ev(n.a, x)), sc(ev(n.b, x)));
    case 'fn': return call(n, x);
  }
  return E.value;
}
const ARITY = { IF: [2, 3], IFERROR: [2, 2], NOT: [1, 1], ROUND: [2, 2], ROUNDUP: [2, 2], ROUNDDOWN: [2, 2], ABS: [1, 1], SUMIF: [2, 3], COUNTIF: [2, 2], AVERAGEIF: [2, 3],
  VLOOKUP: [3, 4], XLOOKUP: [3, 6], INDEX: [2, 3], MATCH: [2, 3], PMT: [3, 5], NPV: [2, 255], IRR: [1, 2], LEFT: [1, 2], RIGHT: [1, 2], MID: [3, 3], LEN: [1, 1], TRIM: [1, 1],
  UPPER: [1, 1], LOWER: [1, 1], DATE: [3, 3], YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1], TEXT: [2, 2],
  SUM: [1, 255], AVERAGE: [1, 255], MIN: [1, 255], MAX: [1, 255], COUNT: [1, 255], COUNTA: [1, 255], AND: [1, 255], OR: [1, 255], CONCAT: [1, 253],
  SUMIFS: [3, 255], COUNTIFS: [2, 255], AVERAGEIFS: [3, 255], TRUE: [0, 0], FALSE: [0, 0],
  CONCATENATE: [1, 255], IFNA: [2, 2], NA: [0, 0], ISBLANK: [1, 1], INT: [1, 1], MOD: [2, 2], MEDIAN: [1, 255] };
// real Excel functions this practice sheet doesn't have, so the message says so instead of #NAME?
const NOT_YET = new Set(('AGGREGATE AVERAGEA BYCOL BYROW CEILING CEILING.MATH CELL CHAR CHOOSE CHOOSECOLS CHOOSEROWS CLEAN CODE COLUMN COLUMNS CORREL '
  + 'COUNTBLANK CUMIPMT CUMPRINC DATEDIF DATEVALUE DAVERAGE DAYS DAYS360 DCOUNT DGET DROP DSUM EDATE EFFECT EOMONTH EVEN EXACT EXP FACT FILTER FIND FIXED '
  + 'FLOOR FLOOR.MATH FORECAST FREQUENCY FV GEOMEAN HLOOKUP HOUR HSTACK HYPERLINK INDIRECT IPMT ISERR ISERROR ISEVEN ISLOGICAL ISNA ISNONTEXT '
  + 'ISNUMBER ISODD ISTEXT LAMBDA LARGE LN LOG LOG10 LOOKUP MAP MAXIFS MINIFS MINUTE MIRR MODE MODE.SNGL MROUND NETWORKDAYS NOMINAL NOW NPER NUMBERVALUE '
  + 'OFFSET PERCENTILE PERCENTILE.INC PERCENTRANK PI POWER PPMT PRODUCT PROPER PV QUARTILE QUARTILE.INC QUOTIENT RAND RANDBETWEEN RANK RANK.EQ RATE REDUCE '
  + 'REPLACE REPT ROW ROWS RRI SCAN SEARCH SECOND SEQUENCE SIGN SLN SLOPE SMALL SORT SORTBY SQRT STDEV STDEV.P STDEV.S SUBSTITUTE SUBTOTAL SUMPRODUCT '
  + 'SUMSQ SWITCH TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TIME TIMEVALUE TODAY TOCOL TOROW TRANSPOSE TRUNC UNIQUE VALUE VAR VAR.P VAR.S VSTACK '
  + 'WEEKDAY WEEKNUM WORKDAY XIRR XMATCH XNPV XOR YEARFRAC').split(' '));
const ALT = {
  TEXTJOIN: 'Use CONCAT or & instead.', HLOOKUP: 'Use XLOOKUP, or INDEX with MATCH, instead.', LOOKUP: 'Use XLOOKUP instead.', XMATCH: 'Use MATCH instead.',
  SUMPRODUCT: 'Use SUMIFS, or SUM over a column that multiplies each row, instead.', MAXIFS: 'Use MAX over the rows you want instead.', MINIFS: 'Use MIN over the rows you want instead.',
  TODAY: 'Type the date with DATE(year, month, day) instead.', NOW: 'Type the date with DATE(year, month, day) instead.', TRUNC: 'Use ROUNDDOWN instead.',
  ISNUMBER: 'Use ISBLANK, or IFERROR around the calculation, instead.', ISERROR: 'Use IFERROR instead.', ISNA: 'Use IFNA instead.', COUNTBLANK: 'Use COUNTIF(range, "") instead.',
  CHOOSE: 'Use IFS instead.', SWITCH: 'Use IFS instead.', SUBSTITUTE: 'Use LEFT, MID and RIGHT with & instead.', VALUE: 'Use --A2 to turn text into a number instead.'
};
function shape(name, a) {
  const ar = ARITY[name], n = a.length, s = k => k === 1 ? '' : 's';
  if (ar && ar[1] === 0 && n > 0) throw new SyntaxErr(`${name}( ) takes no arguments. Leave the brackets empty, or write ${name} on its own.`);
  if (ar && n < ar[0] && ar[1] >= 253) throw new SyntaxErr(`${name} needs at least ${ar[0]} argument${s(ar[0])}, and this formula gives it ${n || 'none'}. Put the cells or values it should use inside ${name}( ).`);
  if (ar && (n < ar[0] || n > ar[1])) throw new SyntaxErr(`${name} takes ${ar[0] === ar[1] ? ar[0] : `${ar[0]} to ${ar[1]}`} argument${s(ar[1])}, and this formula gives it ${n}. Check the commas inside ${name}( ).`);
  if ((name === 'SUMIFS' || name === 'AVERAGEIFS') && n % 2 === 0) throw new SyntaxErr(`${name} needs the range to ${name === 'SUMIFS' ? 'add up' : 'average'} first, then pairs of a range to test and its condition. One condition is missing its pair. Check the commas inside ${name}( ).`);
  if (name === 'COUNTIFS' && n % 2) throw new SyntaxErr('COUNTIFS needs pairs of a range to test and its condition. One range is missing its condition. Check the commas inside COUNTIFS( ).');
  if (name === 'IFS' && (n < 2 || n % 2)) throw new SyntaxErr('IFS needs pairs: a test, then the value to return when that test is TRUE.');
  if (name === 'LET') {
    if (n < 3 || n % 2 === 0) throw new SyntaxErr('LET needs name, value pairs and then the calculation that uses them.');
    for (let i = 0; i < n - 1; i += 2) if (a[i].t !== 'name') throw new SyntaxErr('In LET, each name must be a plain word such as total, not a cell address or a number.');
  }
}
function call(n, x) {
  const name = n.name, a = n.args;
  if (LAZY[name]) return LAZY[name](a, x);
  const f = FN[name]; if (!f) return E.name;
  return f(...a.map(arg => arg.t === 'ref' ? new Rng([[ev(arg, x)]]) : ev(arg, x)));   // a cell reference keeps reference rules, so SUM ignores text in it
}
// numbers as SUM, AVERAGE, MIN and MAX read them: in a range only numbers count; typed straight in, logical values and numeric text count too
function nums(args) {
  const out = [];
  for (const a of args) {
    if (a instanceof Rng) { for (const v of a.flat()) { if (isErr(v)) return v; if (typeof v === 'number') out.push(v); } continue; }
    const v = num(a); if (isErr(v)) return v; out.push(v);
  }
  return out;
}
const total = v => v.reduce((s, x) => s + x, 0);
const wild = s => new RegExp('^' + s.replace(/~([*?~])|([*?])|([.+^${}()|[\]\\/])/g, (m, lit, w, esc) => lit ? '\\' + lit : w ? (w === '*' ? '[\\s\\S]*' : '[\\s\\S]') : '\\' + esc) + '$', 'i');
function crit(c) {
  c = sc(c);
  if (isErr(c)) return v => isErr(v) && v.code === c.code;
  if (typeof c === 'number') return v => typeof v === 'number' && r15(v) === r15(c);
  if (typeof c === 'boolean') return v => v === c;
  if (c === null) return v => v === null;
  let s = String(c), op = '='; const m = /^(<=|>=|<>|=|<|>)/.exec(s); if (m) { op = m[1]; s = s.slice(op.length); }
  if (s === '') return op === '=' ? v => v === null || v === '' : op === '<>' ? v => v !== null && v !== '' : () => false;
  const n = num(s);
  let test;
  if (!isErr(n) && !/^\s*$/.test(s)) test = v => typeof v === 'number' ? cmpv(v, n) : null;
  else if (/^(TRUE|FALSE)$/i.test(s)) { const b = s.toUpperCase() === 'TRUE'; test = v => typeof v === 'boolean' ? cmpv(v, b) : null; }
  else if (op === '=' || op === '<>') { const re = wild(s); test = v => typeof v === 'string' ? (re.test(v) ? 0 : 1) : null; }
  else test = v => typeof v === 'string' ? cmpv(v, s) : null;
  return v => { const c2 = test(v); if (c2 === null) return op === '<>'; return { '=': c2 === 0, '<>': c2 !== 0, '<': c2 < 0, '>': c2 > 0, '<=': c2 <= 0, '>=': c2 >= 0 }[op]; };
}
// cells of `pick` where every [range, criteria] pair matches; ranges must be the same shape
function ifs(pick, pairs) {
  if (!(pick instanceof Rng)) return E.value;
  const tests = []; for (let i = 0; i < pairs.length; i += 2) { const r = pairs[i]; if (!(r instanceof Rng)) return E.value; if (r.h !== pick.h || r.w !== pick.w) return E.value; tests.push([r, crit(pairs[i + 1])]); }
  const out = [];
  for (let i = 0; i < pick.h; i++) for (let j = 0; j < pick.w; j++) if (tests.every(([r, f]) => f(r.rows[i][j]))) out.push(pick.rows[i][j]);
  return out;
}
const numsOf = cells => { if (isErr(cells)) return cells; const out = []; for (const v of cells) { if (isErr(v)) return v; if (typeof v === 'number') out.push(v); } return out; };
const line = r => r.w === 1 ? r.rows.map(x => x[0]) : r.h === 1 ? r.rows[0] : null;
function exactIdx(arr, lv, wildOK) {
  if (typeof lv === 'string' && wildOK && /[*?~]/.test(lv)) { const re = wild(lv); return arr.findIndex(v => typeof v === 'string' && re.test(v)); }
  return arr.findIndex(v => v !== null && typeof v === typeof lv && cmpv(v, lv) === 0);
}
function approxIdx(arr, lv, dir) {   // dir 1: largest value <= lv in ascending data; -1: smallest value >= lv in descending data
  let best = -1;
  for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v === null || typeof v !== typeof lv) continue; const c = cmpv(v, lv); if (dir > 0 ? c <= 0 : c >= 0) best = i; else break; }
  return best;
}
const rounder = mode => (n, d) => {
  n = num(sc(n)); d = num(sc(d)); if (isErr(n)) return n; if (isErr(d)) return d; d = Math.trunc(d);
  const f = 10 ** Math.abs(d), y = r15(d >= 0 ? Math.abs(n) * f : Math.abs(n) / f);
  const r = mode === 0 ? Math.round(y) : mode > 0 ? Math.ceil(y) : Math.floor(y);
  const out = (n < 0 ? -1 : 1) * (d >= 0 ? r / f : r * f); return Object.is(out, -0) ? 0 : out;
};
const text1 = f => (...a) => { const v = a.map(sc); for (const x of v) if (isErr(x)) return x; return f(...v); };
const EPOCH = Date.UTC(1899, 11, 30);
function serialOf(y, m, d) {   // count from the first of the month, so day overflow and DATE(1900,3,0) follow Excel's 29 February 1900
  const first = Date.UTC(y, m - 1, 1);
  return (first - Date.UTC(1899, 11, 31)) / 864e5 + (first >= Date.UTC(1900, 2, 1) ? 1 : 0) + d - 1;
}
function dateOf(s) {   // Excel's 1900 system, including its 29 Feb 1900
  s = Math.floor(s); if (s === 60) return { y: 1900, m: 2, d: 29, wd: 3 }; if (s === 0) return { y: 1900, m: 1, d: 0, wd: 6 };
  const t = new Date(s < 60 ? EPOCH + (s + 1) * 864e5 : EPOCH + s * 864e5);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
}
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function textFmt(v, f) {
  const lit = f.replace(/"[^"]*"|\\./g, '');
  if (/[dy]/i.test(lit) || (/m/i.test(lit) && !/[0#]/.test(lit))) {
    const n = num(v); if (isErr(n)) return n; if (n < 0) return E.value; const t = dateOf(n);
    return f.replace(/"([^"]*)"|\\(.)|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d/gi, (m, q, b) => {
      if (q !== undefined) return q; if (b !== undefined) return b;
      switch (m.toLowerCase()) {
        case 'yyyy': return String(t.y); case 'yy': return String(t.y % 100).padStart(2, '0');
        case 'mmmm': return MON[t.m - 1]; case 'mmm': return MON[t.m - 1].slice(0, 3); case 'mm': return String(t.m).padStart(2, '0'); case 'm': return String(t.m);
        case 'dddd': return DAYS[t.wd]; case 'ddd': return DAYS[t.wd].slice(0, 3); case 'dd': return String(t.d).padStart(2, '0'); default: return String(t.d);
      }
    });
  }
  const m = /^([^0#?.,%]*?)([0#?,]*)(?:\.([0#?]*))?(%?)(.*)$/.exec(f);
  if (!m || (!m[2] && m[3] === undefined)) return typeof v === 'number' ? general(v) : txt(v);
  let n = num(v); if (isErr(n)) return n;
  const strip = s => s.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');
  if (m[4]) n *= 100;
  const dec = m[3] || '', zeros = (dec.match(/0/g) || []).length, places = dec.length;
  let s = rounder(0)(Math.abs(n), places).toFixed(places);
  if (places > zeros) s = s.replace(new RegExp(`0{0,${places - zeros}}$`), '');
  if (s.endsWith('.')) s = s.slice(0, -1);
  let [ip, fp] = s.split('.'); const minInt = (m[2].match(/0/g) || []).length;
  if (ip === '0' && minInt === 0) ip = ''; ip = ip.padStart(minInt, '0');
  if (m[2].includes(',')) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = ip + (fp ? '.' + fp : '');
  return (n < 0 && Number(s) !== 0 ? '-' : '') + strip(m[1]) + body + m[4] + strip(m[5]);
}

const LAZY = {
  IF(a, x) { const c = bool(sc(ev(a[0], x))); if (isErr(c)) return c; if (c) return a[1].t === 'blank' ? 0 : ev(a[1], x); return a.length < 3 ? false : a[2].t === 'blank' ? 0 : ev(a[2], x); },
  IFERROR(a, x) { const v = ev(a[0], x); return isErr(sc(v)) && !(v instanceof Rng && (v.h > 1 || v.w > 1)) ? ev(a[1], x) : v === null ? 0 : v; },
  IFNA(a, x) { const v = ev(a[0], x), s = sc(v); return isErr(s) && s.code === '#N/A' && !(v instanceof Rng && (v.h > 1 || v.w > 1)) ? ev(a[1], x) : v === null ? 0 : v; },
  IFS(a, x) {
    for (let i = 0; i < a.length; i += 2) { const c = bool(sc(ev(a[i], x))); if (isErr(c)) return c; if (c) return ev(a[i + 1], x); }
    return E.na;
  },
  LET(a, x) {
    const vars = { ...x.vars }, y = { ...x, vars };
    for (let i = 0; i < a.length - 1; i += 2) vars[a[i].v] = ev(a[i + 1], y);
    return ev(a[a.length - 1], y);
  }
};
const FN = {
  SUM: (...a) => { const v = nums(a); return isErr(v) ? v : total(v); },
  AVERAGE: (...a) => { const v = nums(a); return isErr(v) ? v : v.length ? total(v) / v.length : E.div0; },
  MIN: (...a) => { const v = nums(a); return isErr(v) ? v : v.length ? Math.min(...v) : 0; },
  MAX: (...a) => { const v = nums(a); return isErr(v) ? v : v.length ? Math.max(...v) : 0; },
  COUNT: (...a) => a.reduce((n, x) => n + (x instanceof Rng ? x.flat().filter(v => typeof v === 'number').length : (x !== null && !isErr(num(x)) && !isErr(x)) ? 1 : 0), 0),
  COUNTA: (...a) => a.reduce((n, x) => n + (x instanceof Rng ? x.flat().filter(v => v !== null).length : 1), 0),
  AND: (...a) => logic(a, v => v.every(Boolean)), OR: (...a) => logic(a, v => v.some(Boolean)),
  NOT: v => { const b = bool(sc(v)); return isErr(b) ? b : !b; },
  ROUND: rounder(0), ROUNDUP: rounder(1), ROUNDDOWN: rounder(-1),
  ABS: v => { const n = num(sc(v)); return isErr(n) ? n : Math.abs(n); },
  SUMIF: (r, c, s) => { const v = numsOf(ifs(s === undefined ? r : s, [r, c])); return isErr(v) ? v : total(v); },
  SUMIFS: (s, ...p) => { const v = numsOf(ifs(s, p)); return isErr(v) ? v : total(v); },
  COUNTIF: (r, c) => { const v = ifs(r, [r, c]); return isErr(v) ? v : v.length; },
  COUNTIFS: (...p) => { const v = ifs(p[0], p); return isErr(v) ? v : v.length; },
  AVERAGEIF: (r, c, s) => { const v = numsOf(ifs(s === undefined ? r : s, [r, c])); return isErr(v) ? v : v.length ? total(v) / v.length : E.div0; },
  AVERAGEIFS: (s, ...p) => { const v = numsOf(ifs(s, p)); return isErr(v) ? v : v.length ? total(v) / v.length : E.div0; },
  VLOOKUP(lv, tb, ci, rl) {
    lv = sc(lv); if (isErr(lv)) return lv; if (!(tb instanceof Rng)) return E.value;
    ci = num(sc(ci)); if (isErr(ci)) return ci; ci = Math.trunc(ci); if (ci < 1) return E.value; if (ci > tb.w) return E.ref;
    const approx = rl === undefined ? true : bool(sc(rl)); if (isErr(approx)) return approx;
    const col = tb.rows.map(r => r[0]); const i = approx ? approxIdx(col, lv, 1) : exactIdx(col, lv, true);
    return i < 0 ? E.na : tb.rows[i][ci - 1] === null ? 0 : tb.rows[i][ci - 1];
  },
  XLOOKUP(lv, la, ra, nf, mm, sm) {
    lv = sc(lv); if (isErr(lv)) return lv; if (!(la instanceof Rng) || !(ra instanceof Rng)) return E.value;
    const arr = line(la); if (!arr) return E.value;
    const vert = la.w === 1 && la.h > 1 || (la.h === 1 && la.w === 1 && ra.h === 1 ? false : la.w === 1);
    if (vert ? ra.h !== la.h : ra.w !== la.w) return E.value;
    mm = mm == null ? 0 : num(sc(mm)); sm = sm == null ? 1 : num(sc(sm)); if (isErr(mm)) return mm; if (isErr(sm)) return sm;
    const order = arr.map((_, i) => sm < 0 ? arr.length - 1 - i : i);
    let idx = -1;
    if (mm === 2) { const re = typeof lv === 'string' ? wild(lv) : null; idx = order.find(i => re ? typeof arr[i] === 'string' && re.test(arr[i]) : arr[i] !== null && cmpv(arr[i], lv) === 0) ?? -1; }
    else {
      idx = order.find(i => arr[i] !== null && typeof arr[i] === typeof lv && cmpv(arr[i], lv) === 0) ?? -1;
      if (idx < 0 && (mm === -1 || mm === 1)) for (const i of order) {
        const v = arr[i]; if (v === null || typeof v !== typeof lv) continue; const c = cmpv(v, lv);
        if (mm === -1 ? c < 0 && (idx < 0 || cmpv(v, arr[idx]) > 0) : c > 0 && (idx < 0 || cmpv(v, arr[idx]) < 0)) idx = i;
      }
    }
    if (idx < 0) return nf == null ? E.na : nf;
    const out = vert ? [ra.rows[idx]] : ra.rows.map(r => [r[idx]]);
    return out.length === 1 && out[0].length === 1 ? (out[0][0] === null ? 0 : out[0][0]) : new Rng(out);
  },
  INDEX(a, r, c) {
    if (!(a instanceof Rng)) a = new Rng([[a]]);
    const one = c === undefined; r = r == null ? 0 : num(sc(r)); c = c == null ? 0 : num(sc(c)); if (isErr(r)) return r; if (isErr(c)) return c;
    r = Math.trunc(r); c = Math.trunc(c); if (one && a.h === 1 && a.w > 1) { c = r; r = 1; }
    if (r < 0 || c < 0 || r > a.h || c > a.w) return E.ref;
    if (c === 0 && a.w === 1) c = 1; if (r === 0 && a.h === 1) r = 1;
    if (r === 0) return new Rng(a.rows.map(row => [row[c - 1]]));
    if (c === 0) return new Rng([a.rows[r - 1]]);
    const v = a.rows[r - 1][c - 1]; return v === null ? 0 : v;
  },
  MATCH(lv, la, mt) {
    lv = sc(lv); if (isErr(lv)) return lv; if (!(la instanceof Rng)) la = new Rng([[la]]);
    const arr = line(la); if (!arr) return E.na;
    mt = mt === undefined ? 1 : num(sc(mt)); if (isErr(mt)) return mt;
    const i = mt === 0 ? exactIdx(arr, lv, true) : approxIdx(arr, lv, mt > 0 ? 1 : -1); return i < 0 ? E.na : i + 1;
  },
  PMT(r, n, pv, fv, ty) {
    const v = [r, n, pv, fv, ty].map(x => num(sc(x ?? 0))); for (const x of v) if (isErr(x)) return x;
    [r, n, pv, fv, ty] = v; if (n === 0) return E.num; if (r === 0) return -(pv + fv) / n;
    const q = (1 + r) ** n; return -(r * (fv + pv * q)) / ((1 + r * (ty ? 1 : 0)) * (q - 1));
  },
  NPV(r, ...vals) { r = num(sc(r)); if (isErr(r)) return r; if (r === -1) return E.div0; const v = nums(vals); return isErr(v) ? v : v.reduce((s, x, i) => s + x / (1 + r) ** (i + 1), 0); },
  IRR(vals, g) {
    const v = nums([vals instanceof Rng ? vals : new Rng([[vals]])]); if (isErr(v)) return v;
    if (!v.some(x => x > 0) || !v.some(x => x < 0)) return E.num;
    let x = g == null ? 0.1 : num(sc(g)); if (isErr(x)) return x;
    for (let k = 0; k < 100; k++) {
      let f = 0, d = 0; v.forEach((c, i) => { f += c / (1 + x) ** i; d -= i * c / (1 + x) ** (i + 1); });
      const nx = x - f / d; if (!Number.isFinite(nx)) return E.num; if (Math.abs(nx - x) < 1e-12) return nx; x = nx;
    }
    return E.num;
  },
  CONCAT: (...a) => { let s = ''; for (const x of a) for (const v of (x instanceof Rng ? x.flat() : [x])) { if (isErr(v)) return v; s += txt(v); } return s; },
  LEFT: text1((t, n = 1) => { n = num(n); if (isErr(n)) return n; if (n < 0) return E.value; return txt(t).slice(0, Math.trunc(n)); }),
  RIGHT: text1((t, n = 1) => { n = num(n); if (isErr(n)) return n; if (n < 0) return E.value; const s = txt(t); return s.slice(Math.max(0, s.length - Math.trunc(n))); }),
  MID: text1((t, s, n) => { s = num(s); n = num(n); if (isErr(s)) return s; if (isErr(n)) return n; if (s < 1 || n < 0) return E.value; return txt(t).substr(Math.trunc(s) - 1, Math.trunc(n)); }),
  LEN: text1(t => txt(t).length),
  TRIM: text1(t => txt(t).replace(/^ +| +$/g, '').replace(/ {2,}/g, ' ')),
  UPPER: text1(t => txt(t).toUpperCase()), LOWER: text1(t => txt(t).toLowerCase()),
  DATE: text1((y, m, d) => {
    const v = [y, m, d].map(num); for (const x of v) if (isErr(x)) return x; [y, m, d] = v.map(Math.trunc);
    if (y < 0 || y >= 10000) return E.num; if (y < 1900) y += 1900; const s = serialOf(y, m, d); return s < 0 || s > 2958465 ? E.num : s;   // 2958465 is 31 December 9999
  }),
  YEAR: text1(s => part(s, 'y')), MONTH: text1(s => part(s, 'm')), DAY: text1(s => part(s, 'd')),
  TEXT: text1((v, f) => textFmt(v, txt(f))),
  TRUE: () => true, FALSE: () => false,
  CONCATENATE: (...a) => {   // one value per argument; a whole range belongs in CONCAT
    let s = '';
    for (const x of a) {
      if (x instanceof Rng && (x.h > 1 || x.w > 1)) throw new SyntaxErr('CONCATENATE joins one cell per argument. To join a whole range, use CONCAT, for example CONCAT(A2:A5).');
      const v = sc(x); if (isErr(v)) return v; s += txt(v);
    }
    return s;
  },
  NA: () => E.na,
  ISBLANK: v => v instanceof Rng ? (v.h === 1 && v.w === 1 ? v.rows[0][0] === null : new Rng(v.rows.map(r => r.map(c => c === null)))) : v === null,   // "" is not blank, as in Excel
  INT: v => { const n = num(sc(v)); return isErr(n) ? n : Math.floor(n); },
  MOD: (n, d) => { n = num(sc(n)); d = num(sc(d)); if (isErr(n)) return n; if (isErr(d)) return d; if (d === 0) return E.div0; const r = r15(n - d * Math.floor(n / d)); return Object.is(r, -0) ? 0 : r; },   // the sign follows the divisor, as in Excel
  MEDIAN: (...a) => { const v = nums(a); if (isErr(v)) return v; if (!v.length) return E.num; v.sort((x, y) => x - y); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; }
};
function part(s, k) { s = num(s); if (isErr(s)) return s; if (s < 0) return E.num; return dateOf(s)[k]; }
function logic(args, f) {
  const v = [];
  for (const a of args) {
    if (a instanceof Rng) { for (const x of a.flat()) { if (isErr(x)) return x; if (typeof x === 'boolean' || typeof x === 'number') v.push(bool(x)); } continue; }
    const b = bool(a); if (isErr(b)) return b; v.push(b);
  }
  return v.length ? f(v) : E.value;
}

const TOO_BIG = 'This formula is too complex to work out here. Make it shorter, or nest fewer functions and brackets.';
/** Work out a formula typed into cell `at` (such as 'C6', or null) of a grid: rows of cell values, where a string starting with = is a formula.
 *  Returns { value, self, message, loops }: self is true when the formula uses its own cell, directly or through other cells; Excel then
 *  shows 0 and a circular-reference warning, and message says how to fix it. loops lists every cell caught in a circular reference.
 *  Throws SyntaxErr when Excel would refuse the formula. */
export function calc(src, grid = [], at = null) {
  let s = String(src).trim(); if (s.startsWith('=')) s = s.slice(1);
  if (!s) throw new SyntaxErr('Type a formula after the equals sign, for example =SUM(B2:B5).');
  const pos = typeof at === 'string' ? cellOf(at) : at;
  try {
    const ast = parse(s), nodes = graph(grid, pos, ast), loops = loopsOf(nodes);
    const names = [...loops].map(k => k.split(',').map(Number)).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([r, c]) => nameOf(r, c));   // reading order
    if (pos && loops.has(pos.r + ',' + pos.c)) return { value: 0, self: true, message: loopHelp(nodes, pos), loops: names };
    let v = ev(ast, { get: sheetOf(grid, loops), vars: {} });
    if (v instanceof Rng) { if (v.h === 1 && v.w === 1) v = v.rows[0][0]; else throw new SyntaxErr('This formula returns several cells. The answer here is one value, so narrow it to a single cell.'); }
    if (v === null) v = 0;
    if (typeof v === 'number' && !Number.isFinite(v)) v = E.num;
    return { value: v, self: false, message: '', loops: names };
  } catch (e) { if (e instanceof RangeError) throw new SyntaxErr(TOO_BIG); throw e; }   // a stack overflow is the browser's limit, not a message for the learner
}
/** Evaluate one formula against a grid and return its value. Throws SyntaxErr when Excel would refuse the formula. */
export const evaluate = (src, grid = [], at = null) => calc(src, grid, at).value;
/** Function names and whether a cell is referenced, for mustUse and for formulas that just type the number in. */
export function inspect(src) {
  const fns = new Set(); let refs = false;
  const walk = n => { if (!n || typeof n !== 'object') return; if (n.t === 'fn') fns.add(n.name); if (n.t === 'ref' || n.t === 'range') refs = true; for (const k of ['a', 'b']) if (n[k] && n[k].t) walk(n[k]); (n.args || []).forEach(walk); };
  let s = String(src).trim(); if (s.startsWith('=')) s = s.slice(1); walk(parse(s));
  return { fns, refs };
}
export function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
export const cellAt = cellOf;

// ---------- grading a sheet step (shared by the player and tools/build.py)
// step: { grid, target, solution, answer, tolerance?, mustUse?, looseText? }. A text answer must match exactly, capitals and spaces
// included, because TRIM, UPPER and LOWER steps depend on that. looseText: true ignores capitals and spaces at the start and end.
export const isErrCode = s => typeof s === 'string' && ERRS.includes(s.toUpperCase());
const squash = s => s.trim().replace(/ +/g, ' ');
export function sameAnswer(step, v) {
  const want = step.answer, tol = step.tolerance ?? 1e-9;
  if (typeof want === 'number') return typeof v === 'number' && Math.abs(v - want) <= Math.max(tol, 1e-9 * Math.abs(want));
  if (typeof want === 'boolean') return v === want;
  if (isErrCode(want)) return isErr(v) && v.code === want.toUpperCase();
  if (typeof want !== 'string' || isErr(v) || typeof v === 'boolean') return false;
  return step.looseText ? txt(v).trim().toLowerCase() === want.trim().toLowerCase() : typeof v === 'string' && v === want;
}
function mismatch(step, v) {
  const want = step.answer;
  if (typeof want !== 'string' || isErrCode(want)) return `Your formula gives ${show(v)} and the expected value is ${show(want)}.`;
  if (typeof v === 'string') {
    const why = v.toLowerCase() === want.toLowerCase() ? ' The letters match, but the capitals are different.'
      : squash(v) === squash(want) ? ' The words match, but the spaces are different.'
      : squash(v).toLowerCase() === squash(want).toLowerCase() ? ' The words match, but the capitals and spaces are different.' : '';
    return `Your formula gives the text “${v}” and the expected text is “${want}”.${why}`;
  }
  if (typeof v === 'number' && txt(v) === want) return `Your formula gives the number ${show(v)}, and this step expects the text “${want}”. Build the result with a text function or &, so the cell holds text.`;
  return `Your formula gives ${show(v)} and the expected text is “${want}”.`;
}
/** Grade a formula for a sheet step. Returns the calc() result plus { fns, refs, correct, why, note }; why is null when correct,
 *  otherwise 'circular', 'value', 'mustUse' or 'typed'. Throws SyntaxErr when Excel would refuse the formula. */
export function gradeSheet(step, src) {
  const res = calc(src, step.grid || [], step.target), info = inspect(src);
  const g = { ...res, ...info, correct: false, why: null, note: '' }, works = `One formula that works:\n${step.solution}`;
  if (res.self) return { ...g, why: 'circular', note: `${res.message} ${works}` };
  const same = sameAnswer(step, res.value);
  const missing = (step.mustUse || []).filter(fn => !info.fns.has(String(fn).toUpperCase()));
  let refsNeeded = false; try { refsNeeded = inspect(step.solution).refs; } catch { }
  if (same && missing.length) return { ...g, why: 'mustUse', missing, note: `The value is right, but this step asks you to use ${missing.join(' and ')}. ${works}` };
  if (same && refsNeeded && !info.refs) return { ...g, why: 'typed', note: `The value is right, but the formula types the numbers in. Point it at the cells instead, so it updates when they change. ${works}` };
  if (same) return { ...g, correct: true };
  return { ...g, why: 'value', note: `${mismatch(step, res.value)} ${works}` };
}
