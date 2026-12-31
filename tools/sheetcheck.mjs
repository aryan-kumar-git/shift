// Checks sheet steps for tools/build.py with the player's own engine and grading (js/formula.js).
// Input on stdin: JSON [{ "where": "...", "step": { grid, target, solution, answer, ... } }]. Output on stdout: a JSON list of error lines.
// Runs under Node.js (node tools/sheetcheck.mjs) or Deno (deno run tools/sheetcheck.mjs); it needs no file, network or other permissions.
import process from 'node:process';
import { calc, gradeSheet, cellAt, colName, asText, isErr } from '../js/formula.js';

async function stdin() {   // one code path for both runtimes: Deno supports node:process
  const parts = []; for await (const c of process.stdin) parts.push(c);
  const all = new Uint8Array(parts.reduce((n, c) => n + c.length, 0)); let at = 0;
  for (const c of parts) { all.set(c, at); at += c.length; }
  return new TextDecoder().decode(all);
}
const say = v => isErr(v) ? v.code : typeof v === 'string' ? JSON.stringify(v) : asText(v);
const errors = [];
for (const { where, step } of JSON.parse(await stdin())) {
  const grid = step.grid, sol = step.solution, tgt = cellAt(step.target);
  const raw = grid[tgt.r] ? grid[tgt.r][tgt.c] : null;
  if (raw !== null && raw !== undefined && raw !== '') errors.push(`${where}: grid cell ${step.target} is the target, so it must be empty (null)`);
  // every formula in the grid must be one Excel accepts, and none may loop
  const loops = new Set();
  grid.forEach((row, r) => row.forEach((v, c) => {
    if (typeof v !== 'string' || !v.startsWith('=')) return;
    try { calc(v, grid, { r, c }).loops.forEach(x => loops.add(x)); }
    catch (e) { errors.push(`${where}: grid cell ${colName(c)}${r + 1} has a formula Excel would refuse, ${v}: ${e.message}`); }
  }));
  if (loops.size) errors.push(`${where}: grid cells ${[...loops].join(', ')} form a circular reference, so Excel would show 0 in them`);
  // the solution, worked out in the target cell, must pass the same grading a learner gets
  let g;
  try { g = gradeSheet(step, sol); }
  catch (e) { errors.push(`${where}: solution ${sol} can't be worked out: ${e.message}`); continue; }
  if (g.why === 'circular') errors.push(`${where}: solution ${sol} uses its own target cell ${step.target}, a circular reference`);
  else if (g.why === 'value') errors.push(`${where}: solution ${sol} gives ${say(g.value)} on this grid, but the answer is ${JSON.stringify(step.answer)}${step.looseText ? ' (looseText)' : ''}. Fix the answer or the solution.`);
  else if (g.why === 'mustUse') errors.push(`${where}: solution ${sol} doesn't use ${g.missing.join(' and ')}, which mustUse asks for`);
  else if (!g.correct) errors.push(`${where}: solution ${sol} is graded wrong: ${g.note.split('\n')[0]}`);
}
console.log(JSON.stringify(errors));
