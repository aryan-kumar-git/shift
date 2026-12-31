// Progress engine. Everything you do is an append-only event; all numbers (fuel, odometer, gears,
// review schedule) are recomputed from the events. Two devices can therefore merge by simple union.
const KEY = 'shift.events.v1';
const DEV_KEY = 'shift.device';
export const FUEL = { firstTry: 10, retry: 3, review: 2, lesson: 20, gearTest: 50, capstone: 100, comeback: 20, dailyCap: 200 };

const dev = localStorage.getItem(DEV_KEY) || (() => {
  const d = Math.random().toString(36).slice(2, 8); localStorage.setItem(DEV_KEY, d); return d;
})();
let events = load();
const listeners = new Set();

function load() {
  const raw = localStorage.getItem(KEY);
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; }
  catch {                                   // never overwrite unreadable progress without keeping a copy
    if (raw && !localStorage.getItem(KEY + '.unreadable')) try { localStorage.setItem(KEY + '.unreadable', raw); } catch { }
    return [];
  }
}
/** Shape check for events arriving from a backup file or another device. */
export const validEvent = e => !!e && typeof e.id === 'string' && Number.isFinite(e.t) && typeof e.type === 'string'
  && (e.type !== 'review' || [1, 2, 3, 4].includes(e.rating));
/** Pull in events another tab or window saved, so neither overwrites the other. Returns how many were new. */
function absorb(list) {
  const seen = new Set(events.map(e => e.id)); let added = 0;
  for (const e of list) if (e && e.id && !seen.has(e.id)) { events.push(e); seen.add(e.id); added++; }
  if (added) events.sort((a, b) => a.t - b.t);
  return added;
}
let full = false;
export const storageFull = () => full;
function save() {
  absorb(load());
  try { localStorage.setItem(KEY, JSON.stringify(events)); full = false; }
  catch { full = true; }                    // keep going: the answer stays in memory and is saved by the next successful write
  listeners.forEach(f => f());
}
// another tab or window saved: merge its events in memory (the stored copy already holds both)
window.addEventListener('storage', e => { if (e.key === KEY && absorb(load())) listeners.forEach(f => f()); });
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }
export function allEvents() { return events; }

export function log(type, data = {}) {
  const e = { id: `${Date.now().toString(36)}-${dev}-${Math.random().toString(36).slice(2, 6)}`, t: Date.now(), dev, type, ...data };
  events.push(e); save(); return e;
}
/** Merge events from another device (or a backup file). Returns how many were new. */
export function merge(incoming) {
  const seen = new Set(events.map(e => e.id)); let added = 0;
  for (const e of incoming || []) if (validEvent(e) && !seen.has(e.id)) { events.push(e); seen.add(e.id); added++; }
  if (added) { events.sort((a, b) => a.t - b.t); save(); }
  return added;
}
export function resetAll() { events = []; try { localStorage.setItem(KEY, '[]'); } catch { } listeners.forEach(f => f()); }

// ---------- dates ----------
export const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n).getTime()); };

// ---------- derived state ----------
export function derive(course, now = Date.now()) {
  const st = {
    fuel: 0, fuelToday: 0, lessonsDone: new Set(), stepFirstTry: new Map(), activeDays: new Set(),
    reviewsByDay: new Map(), gearTests: new Map(), trackDays: [], surprises: [], capstones: new Set(), settings: {}
  };
  const fuelByDay = new Map();
  const paidSteps = new Set();
  const addFuel = (t, n, capped = true) => {
    const k = dayKey(t); const cur = fuelByDay.get(k) || 0;
    const add = capped ? Math.max(0, Math.min(n, FUEL.dailyCap - cur)) : n;
    fuelByDay.set(k, cur + add); st.fuel += add;
  };
  let lastActive = null;
  for (const e of events) {
    const k = dayKey(e.t);
    const markActive = () => {
      if (lastActive && lastActive !== k && addDays(lastActive, 1) !== k && !st.activeDays.has(k)) addFuel(e.t, FUEL.comeback);
      st.activeDays.add(k); if (!lastActive || k > lastActive) lastActive = k;
    };
    switch (e.type) {
      case 'answer': {                    // fuel is paid once per lesson step; replays and Track Day answers are practice
        const key = e.lesson ? `${e.lesson}:${e.step}` : null;
        if (e.correct && key && !paidSteps.has(key)) { paidSteps.add(key); addFuel(e.t, e.firstTry ? FUEL.firstTry : FUEL.retry); }
        if (!e.correct && e.conf === 'sure') st.surprises.push(e);
        break;
      }
      case 'lesson_done':
        if (!st.lessonsDone.has(e.lesson)) { addFuel(e.t, FUEL.lesson); st.lessonsDone.add(e.lesson); }
        markActive(); break;
      case 'review': {
        if (e.rating >= 3) addFuel(e.t, FUEL.review);
        if (!e.correct && e.conf === 'sure') st.surprises.push(e);
        st.reviewsByDay.set(k, (st.reviewsByDay.get(k) || 0) + 1);
        if (st.reviewsByDay.get(k) >= 3) markActive();
        break;
      }
      case 'gear_test':
        if (e.passed) {
          if (!st.gearTests.has(`${e.section}:${e.gear}`)) addFuel(e.t, FUEL.gearTest);   // paid on the first pass only
          st.gearTests.set(`${e.section}:${e.gear}`, true);
          for (const l of e.lessons || []) st.lessonsDone.add(l); markActive();
        }
        break;
      case 'trackday': if (!st.trackDays.some(x => x.trackday === e.trackday)) addFuel(e.t, FUEL.lesson); st.trackDays.push(e); markActive(); break;
      case 'capstone': if (!st.capstones.has(e.section)) { st.capstones.add(e.section); addFuel(e.t, FUEL.capstone, false); } markActive(); break;
      case 'setting': st.settings[e.key] = e.value; break;
    }
  }
  st.fuelToday = fuelByDay.get(dayKey(now)) || 0;
  Object.assign(st, streak(st.activeDays, now));
  st.cards = schedule(course, now);
  st.due = st.cards.filter(c => c.due <= now);
  st.gears = gears(course, st);
  return st;
}

const fiveOfSeven = (active, k) => { let n = 0; for (let i = 0; i < 7; i++) if (active.has(addDays(k, -i))) n++; return n >= 5; };
/** Odometer: consecutive active days. A missed day is covered when you were active on 5 of the 7 days ending that day,
 *  otherwise by a spare tyre.
 *  You earn one spare tyre per 5 active days (hold at most 2). Today doesn't break the streak until it's over. */
function streak(active, now) {
  const today = dayKey(now);
  if (!active.size) return { odometer: 0, spares: 0, weekDays: 0, best: 0, todayDone: false };
  const first = [...active].sort()[0];
  let run = 0, best = 0, spares = 0, earned = 0;
  for (let k = first; k <= today; k = addDays(k, 1)) {
    if (active.has(k)) { run++; earned++; if (earned % 5 === 0) spares = Math.min(2, spares + 1); }
    else if (k === today) { /* still time today */ }
    else if (fiveOfSeven(active, k)) run++;            // the weekly goal: active on 5 of the last 7 days covers this gap
    else if (spares > 0) { spares--; run++; }       // a spare tyre covers the gap and keeps the odometer rolling
    else { run = 0; earned = 0; }
    best = Math.max(best, run);
  }
  // this week (Mon-Sun): active days so far
  const d = new Date(now); const dow = (d.getDay() + 6) % 7; let weekDays = 0;
  for (let i = 0; i <= dow; i++) if (active.has(addDays(today, -i))) weekDays++;
  return { odometer: run, spares, weekDays, best, todayDone: active.has(today) };
}

// ---------- spaced repetition (FSRS via ts-fsrs, loaded as a global) ----------
let _fsrs;
const fsrs = () => _fsrs || (_fsrs = window.FSRS.fsrs({ request_retention: 0.9, enable_fuzz: false }));

/** Replays every card's reviews through FSRS. A card enters the queue when its lesson is finished. */
function schedule(course, now) {
  const cards = new Map();
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (e.type === 'lesson_done' || (e.type === 'gear_test' && e.passed)) {
      for (const lid of e.type === 'lesson_done' ? [e.lesson] : e.lessons || []) {
        const lesson = course.lessonIndex[lid]; if (!lesson) continue;
        for (const q of lesson.cards || []) if (!cards.has(q.id)) {
          cards.set(q.id, { id: q.id, lesson: lid, section: lesson.section, q, card: window.FSRS.createEmptyCard(new Date(e.t)) });
        }
      }
    } else if (e.type === 'review' && cards.has(e.card)) {
      const c = cards.get(e.card);
      try { c.card = fsrs().next(c.card, new Date(e.t), e.rating).card; } catch { /* a malformed review is skipped, never fatal */ }
    }
  }
  return [...cards.values()].map(c => ({ ...c, due: new Date(c.card.due).getTime() }));
}

function gears(course, st) {
  const out = {};
  for (const sec of course.sections) {
    let gear = 0;
    for (const g of sec.gears) {
      const ids = g.lessons || [];
      const done = (ids.length && ids.every(id => st.lessonsDone.has(id))) || st.gearTests.get(`${sec.id}:${g.n}`);
      if (done && gear === g.n - 1) gear = g.n; else break;
    }
    if (gear === 4 && st.capstones.has(sec.id)) gear = 5;   // gear 5 is the capstone itself
    const overdue = st.cards.filter(c => c.section === sec.id && c.due < Date.now() - 2 * 864e5).length;
    out[sec.id] = { gear, service: overdue >= 5, overdue, plate: st.capstones.has(sec.id) };
  }
  return out;
}
