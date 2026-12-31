// SHIFT formula engine: a small Excel-compatible evaluator for practice sheets.
// A1 references and ranges, Excel operator precedence (negation, %, ^, * /, + -, &, comparisons) and the functions in FN.
// Behaviour follows Microsoft's documented function pages; the unit tests cite each page they take a value from.

export class FErr { constructor(code) { this.code = code; } toString() { return this.code; } }
export class SyntaxErr extends Error {}
export const isErr = v => v instanceof FErr;
const E = { div0: new FErr('#DIV/0!'), na: new FErr('#N/A'), value: new FErr('#VALUE!'), ref: new FErr('#REF!'), name: new FErr('#NAME?'), num: new FErr('#NUM!') };
const ERRS = ['#DIV/0!', '#N/A', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#NULL!'];
class Rng { constructor(rows) { this.rows = rows; } get h() { return this.rows.length; } get w() { return this.rows[0] ? this.rows[0].length : 0; } flat() { return this.rows.flat(); } }

// ---------- tokens and parser
const RE = {
  ws: /\s+/y, str: /"((?:[^"]|"")*)"/y, err: /#(DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!)/iy,
  ref: /(\$?[A-Za-z]{1,3}\$?\d+)(?::(\$?[A-Za-z]{1,3}\$?\d+))?(?![A-Za-z0-9_(.])/y,
  num: /(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/y, name: /[A-Za-z_][A-Za-z0-9_.]*/y, op: /<=|>=|<>|[-+*/^&%=<>(),]/y
};
function tokenize(src) {
  const out = []; let i = 0, m;
  const at = re => { re.lastIndex = i; const r = re.exec(src); if (r) i = re.lastIndex; return r; };
  while (i < src.length) {
    if (at(RE.ws)) continue;
    if ((m = at(RE.str))) out.push({ k: 'str', v: m[1].replace(/""/g, '"') });
    else if ((m = at(RE.err))) out.push({ k: 'err', v: m[0].toUpperCase() });
    else if ((m = at(RE.ref))) out.push({ k: 'ref', a: m[1], b: m[2] });
    else if ((m = at(RE.num))) out.push({ k: 'num', v: parseFloat(m[0]) });
    else if ((m = at(RE.name))) out.push({ k: 'name', v: m[0].toUpperCase() });
    else if ((m = at(RE.op))) out.push({ k: 'op', v: m[0] });
    else if (src[i] === '"') throw new SyntaxErr('A text value is missing its closing quote mark. Put " at the end of the text.');
    else throw new SyntaxErr(`The character ${src[i]} can't be used here. Remove it, or put text inside quote marks.`);
  }
  return out;
}
const cellOf = s => { const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(s); let c = 0; for (const ch of m[1].toUpperCase()) c = c * 26 + ch.charCodeAt(0) - 64; return { r: +m[2] - 1, c: c - 1 }; };

export function parse(src) {
  const t = tokenize(src); let p = 0;
  const isOp = v => t[p] && t[p].k === 'op' && t[p].v === v;
  const expect = (v, msg) => { if (!isOp(v)) throw new SyntaxErr(msg); p++; };
  const bin = (next, ops) => () => { let a = next(); while (t[p] && t[p].k === 'op' && ops.includes(t[p].v)) { const op = t[p++].v; a = { t: 'bin', op, a, b: next() }; } return a; };
  const unary = () => { if (isOp('-') || isOp('+')) { const op = t[p++].v; const a = unary(); return op === '-' ? { t: 'neg', a } : a; } return primary(); };
  const pct = () => { let a = unary(); while (isOp('%')) { p++; a = { t: 'pct', a }; } return a; };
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
        p++; const args = [];
        if (!isOp(')')) for (;;) { args.push(isOp(',') || isOp(')') ? { t: 'blank' } : cmp()); if (isOp(',')) { p++; continue; } break; }
        expect(')', `A bracket is missing. Close ${k.v}( with ) after its last argument.`);
        return { t: 'fn', name: k.v.replace(/^_XLFN\./, ''), args };
      }
      if (k.v === 'TRUE' || k.v === 'FALSE') return { t: 'bool', v: k.v === 'TRUE' };
      return { t: 'name', v: k.v };
    }
    if (k.v === '(') { const e = cmp(); expect(')', 'A bracket is missing. Every ( needs a matching ).'); return e; }
    throw new SyntaxErr(`The formula has ${k.v} where a value or a cell was expected. Check the operators around it.`);
  }
  const ast = cmp();
  if (p < t.length) throw new SyntaxErr(isOp(')') ? 'There is a ) without a matching (. Remove it or add the missing (.' : 'Two values sit next to each other with nothing between them. Add an operator such as + or a comma.');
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
const txt = v => v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : typeof v === 'number' ? general(v) : String(v);
const sc = v => v instanceof Rng ? (v.h === 1 && v.w === 1 ? v.rows[0][0] : E.value) : v;
function general(n) {
  if (Object.is(n, -0) || n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e11 || a < 1e-9) return n.toExponential(5).replace(/\.?0+e/, 'e').replace('e', 'E');
  return String(Number(n.toPrecision(10)));
}
/** What a cell shows for a value: Excel's General format, TRUE/FALSE, or the error code. */
export const show = v => isErr(v) ? v.code : txt(v);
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
  if (op === '+') return x + y; if (op === '-') return x - y; if (op === '*') return x * y;
  if (op === '/') return y === 0 ? E.div0 : x / y;
  if (x === 0 && y === 0) return E.num; const r = x ** y; return Number.isFinite(r) ? r : E.num;
}

// ---------- evaluation
function sheetOf(grid) {
  const memo = new Map(), busy = new Set();
  const get = (r, c) => {
    const raw = grid[r] ? grid[r][c] : undefined;
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'string' && ERRS.includes(raw.toUpperCase())) return new FErr(raw.toUpperCase());
    if (typeof raw === 'string' && raw.startsWith('=')) {
      const k = r + ',' + c; if (memo.has(k)) return memo.get(k); if (busy.has(k)) return E.ref;
      busy.add(k); let v; try { v = sc(ev(parse(raw.slice(1)), { get, vars: {} })); if (v === null) v = 0; } catch { v = E.value; }
      busy.delete(k); memo.set(k, v); return v;
    }
    return raw;
  };
  return get;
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
    case 'neg': { const v = num(sc(ev(n.a, x))); return isErr(v) ? v : -v; }
    case 'pct': { const v = num(sc(ev(n.a, x))); return isErr(v) ? v : v / 100; }
    case 'bin': return binop(n.op, sc(ev(n.a, x)), sc(ev(n.b, x)));
    case 'fn': return call(n, x);
  }
  return E.value;
}
const ARITY = { IF: [2, 3], IFERROR: [2, 2], NOT: [1, 1], ROUND: [2, 2], ROUNDUP: [2, 2], ROUNDDOWN: [2, 2], ABS: [1, 1], SUMIF: [2, 3], COUNTIF: [2, 2], AVERAGEIF: [2, 3],
  VLOOKUP: [3, 4], XLOOKUP: [3, 6], INDEX: [2, 3], MATCH: [2, 3], PMT: [3, 5], NPV: [2, 255], IRR: [1, 2], LEFT: [1, 2], RIGHT: [1, 2], MID: [3, 3], LEN: [1, 1], TRIM: [1, 1],
  UPPER: [1, 1], LOWER: [1, 1], DATE: [3, 3], YEAR: [1, 1], MONTH: [1, 1], DAY: [1, 1], TEXT: [2, 2] };
function call(n, x) {
  const name = n.name, a = n.args, ar = ARITY[name];
  if (ar && (a.length < ar[0] || a.length > ar[1])) throw new SyntaxErr(`${name} takes ${ar[0] === ar[1] ? ar[0] : `${ar[0]} to ${ar[1]}`} argument${ar[1] === 1 ? '' : 's'}, and this formula gives it ${a.length}. Check the commas inside ${name}( ).`);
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
function serialOf(y, m, d) { const s = (Date.UTC(y, m - 1, d) - EPOCH) / 864e5; return s < 61 ? s - 1 : s; }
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
  IFS(a, x) {
    if (a.length < 2 || a.length % 2) throw new SyntaxErr('IFS needs pairs: a test, then the value to return when that test is TRUE.');
    for (let i = 0; i < a.length; i += 2) { const c = bool(sc(ev(a[i], x))); if (isErr(c)) return c; if (c) return ev(a[i + 1], x); }
    return E.na;
  },
  LET(a, x) {
    if (a.length < 3 || a.length % 2 === 0) throw new SyntaxErr('LET needs name, value pairs and then the calculation that uses them.');
    const vars = { ...x.vars }, y = { ...x, vars };
    for (let i = 0; i < a.length - 1; i += 2) { if (a[i].t !== 'name') throw new SyntaxErr('In LET, each name must be a plain word such as total, not a cell address or a number.'); vars[a[i].v] = ev(a[i + 1], y); }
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
    if (y < 0 || y >= 10000) return E.num; if (y < 1900) y += 1900; const s = serialOf(y, m, d); return s < 0 ? E.num : s;
  }),
  YEAR: text1(s => part(s, 'y')), MONTH: text1(s => part(s, 'm')), DAY: text1(s => part(s, 'd')),
  TEXT: text1((v, f) => textFmt(v, txt(f)))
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

/** Evaluate one formula against a grid (rows of cell values; a string starting with = is a formula). Throws SyntaxErr when Excel would refuse the formula. */
export function evaluate(src, grid = []) {
  let s = String(src).trim(); if (s.startsWith('=')) s = s.slice(1);
  if (!s) throw new SyntaxErr('Type a formula after the equals sign, for example =SUM(B2:B5).');
  let v = ev(parse(s), { get: sheetOf(grid), vars: {} });
  if (v instanceof Rng) { if (v.h === 1 && v.w === 1) v = v.rows[0][0]; else throw new SyntaxErr('This formula returns several cells. The answer here is one value, so narrow it to a single cell.'); }
  if (v === null) v = 0;
  if (typeof v === 'number' && !Number.isFinite(v)) v = E.num;
  return v;
}
/** Function names and whether a cell is referenced, for mustUse and for formulas that just type the number in. */
export function inspect(src) {
  const fns = new Set(); let refs = false;
  const walk = n => { if (!n || typeof n !== 'object') return; if (n.t === 'fn') fns.add(n.name); if (n.t === 'ref' || n.t === 'range') refs = true; for (const k of ['a', 'b']) if (n[k] && n[k].t) walk(n[k]); (n.args || []).forEach(walk); };
  let s = String(src).trim(); if (s.startsWith('=')) s = s.slice(1); walk(parse(s));
  return { fns, refs };
}
export const colName = i => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
export const cellAt = cellOf;
