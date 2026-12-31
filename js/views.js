import * as S from './store.js';
import { loadLesson, nextLesson, nextBonus, md, esc } from './content.js';
import { Activities } from './activities.js';
import * as Sync from './sync.js';
import { icon, nav, odometer, fuelGauge, weekStrip, tyres, shifter, plural, art, fillArt, dial } from './ui.js';
import { emblem } from './emblems.js';
import { ICON } from './icons.js';
import { calm, swapCard, sinceLastVisit } from './motion.js';
import { mountScratch } from './scratch.js';

const $ = (sel, root = document) => root.querySelector(sel);
const go = hash => { location.hash = hash; };
const trackOf = (c, sec) => c.trackIndex[c.sectionIndex[sec].track];
const ready = s => s.gears.some(g => g.lessons && g.lessons.length);

function shell(view, active, inner) {
  view.innerHTML = `${nav(active)}<div class="page">${inner}</div>`;
}

// ---------- Today ----------
/** True once a day: the first Today of the day gets the instrument sweep, later visits stay still. */
function ignition() {
  try { const k = 'shift.ignition', d = S.dayKey(Date.now()); if (localStorage.getItem(k) === d) return false; localStorage.setItem(k, d); return true; } catch { return false; }
}
/** Counts a number up from zero. The final value is in the markup, so nothing depends on the animation. */
function countUp(el, ms = 650) {
  const end = Number(el.textContent.replace(/[^0-9]/g, '')); if (!end || calm()) return;
  const pre = el.textContent.startsWith('+') ? '+' : ''; const t0 = performance.now();
  const step = t => { const f = Math.min(1, (t - t0) / ms); el.textContent = pre + Math.round(end * (1 - (1 - f) ** 3)); if (f < 1) requestAnimationFrame(step); };
  el.textContent = pre + '0'; requestAnimationFrame(step);
}
export function home(view, c, st) {
  const next = nextLesson(c, st), bonus = nextBonus(c, st);
  const due = Math.min(st.due.length, 15);
  const td = c.trackdays.find(t => !st.trackDays.some(e => e.trackday === t.id));
  const services = c.sections.filter(s => st.gears[s.id].service);
  const now = new Date(); const hr = now.getHours();
  const hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  const active = c.sections.filter(s => ready(s));

  // tonight's lesson fills its track's colour world: the one large coloured area on Today
  const tonight = next ? (() => {
    const sec = c.sectionIndex[next.section];
    const steps = [['Warm-up', due ? plural(due, 'card') : 'Nothing due', !due], ['Study', `${Math.max(5, Math.round(next.minutes * 0.6))} min`],
      ['Quiz', plural(next.quiz || 0, 'question')], ['Pit notes', '5–10 min']];
    return `<section class="tonight-w" data-track="${sec.track}" aria-labelledby="tn-title">
      <div class="tn-band"><p class="tn-sec">${esc(sec.title)}</p><p class="tn-gear">Gear ${next.gear}</p></div>
      <div class="tn-body">
        <div class="tn-head"><div><p class="tn-kick">${st.todayDone ? 'Next up' : 'Tonight’s lesson'}, about ${next.minutes} min</p>
          <h2 class="k-h1" id="tn-title">${esc(next.title)}</h2></div>${art(next.section) || `<span class="tn-emb">${emblem(sec.track, st.gears[sec.id].gear)}</span>`}</div>
        <ol class="tn-steps">${steps.map(([b, s, skip]) => `<li${skip ? ' class="skip"' : ''}><b>${b}</b><span>${s}</span></li>`).join('')}</ol>
        <a class="key primary wide tn-go" href="#/lap">${ICON.play}<span>${st.todayDone ? 'Keep going' : 'Start tonight’s lesson'}</span></a>
        ${!st.todayDone && st.due.length >= 3 ? `<a class="quiet tn-short" href="#/review?n=3">Short on time? Three warm-up cards keep the streak.</a>` : ''}
      </div></section>`; })() : `
    <section class="tonight-w" aria-labelledby="tn-title"><div class="tn-body">
      <h2 class="k-h1" id="tn-title">You’re ahead of the course</h2>
      <p class="muted">New lessons are on the way. ${due ? 'Clear your warm-up cards meanwhile.' : 'Try the Engine Bay bonus or Track Day.'}</p>
      ${due ? `<a class="key primary wide" href="#/review">Review ${plural(due, 'card')}</a>` : ''}</div></section>`;

  shell(view, 'today', `
  <header class="greet greet-dial"><div><p>${now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p><h1>${hello}</h1></div>${dial('today')}</header>
  <section class="cluster${ignition() ? ' ignition' : ''}" aria-label="Your dashboard">
    <div class="c-odo">${odometer(st.odometer)}<p class="c-cap"><span><b>${plural(st.odometer, 'day')}</b> in a row</span>${tyres(st.spares)}</p></div>
    <div class="c-fuel">${fuelGauge(st.fuelToday)}<p class="c-cap"><span><b>${st.fuelToday}</b> / ${S.FUEL.dailyCap} fuel today</span></p></div>
    <div class="c-week">${weekStrip(st.activeDays)}<p class="c-cap">${st.weekDays} of 5 days this week${st.best > st.odometer ? `, best run ${st.best}` : ''}</p></div>
  </section>
  ${Sync.status().paused ? `<p class="service"><b>Sync paused.</b> Microsoft wants you to sign in again. Your progress is safe on this device. <a href="#/garage">Sign in in Garage</a></p>` : ''}
  ${services.length ? `<p class="service"><b>Service light on:</b> ${services.map(s => esc(s.title)).join(', ')}. Your warm-up clears it.</p>` : ''}
  <div class="today-grid">
    ${tonight}
    <section class="works"><h2 class="k-h2">Skills in the works</h2>
      ${active.map(s => { const g = st.gears[s.id]; const gn = Math.min(5, g.gear + 1);
        const ls = s.gears.find(x => x.n === gn)?.lessons || []; const done = ls.filter(id => st.lessonsDone.has(id)).length;   // only the gear you are working on
        return `<a class="w-row" href="#/section/${s.id}" data-track="${s.track}">${emblem(s.track, g.gear)}
          <span class="w-txt"><b data-share="s-${s.id}">${esc(s.title)}</b>${ls.length ? `<span class="w-bar" aria-hidden="true"><i style="width:${(done / ls.length * 100).toFixed(0)}%"></i></span>` : ''}
          <span class="sub">${g.gear ? `Gear ${g.gear} of 5 done. ` : ''}${ls.length ? `${done} of ${ls.length} lessons in gear ${gn}` : `Gear ${gn} lessons are being written`}</span></span>${icon.chev}</a>`; }).join('')}
      <a class="see-all" href="#/course">See all ${c.sections.length} skills</a>
    </section>
    <div class="tiles">
      ${td ? `<a class="tile" href="#/trackday/${td.id}" data-track="think"><span class="tile-ico">${ICON.flag}</span><span class="t-k">Track Day</span><b>${esc(td.title)}</b><span class="t-s">Weekly interview round, about 20 min</span></a>` : ''}
      ${bonus ? `<a class="tile" href="#/lesson/${bonus.id}" data-track="engine">${art('bay', 's48') || `<span class="tile-ico">${icon.piston}</span>`}<span class="t-k">Engine Bay bonus</span><b>${esc(bonus.title)}</b><span class="t-s">${bonus.minutes} min, any time</span></a>` : ''}
    </div>
  </div>`);
}

// ---------- Course map: one road per track, one stop per skill ----------
export function courseMap(view, c, st) {
  const next = nextLesson(c, st);
  const stop = s => {
    const g = st.gears[s.id]; const open = ready(s);
    const k = g.plate ? 'done' : next && next.section === s.id ? 'now' : !open ? 'later' : g.gear ? 'going' : 'open';
    const face = k === 'done' ? ICON.check : k === 'later' ? '' : `<span class="k-num">${Math.min(5, g.gear + 1)}</span>`;
    const sub = g.plate ? (s.resume ? 'On your resume' : 'Capstone done') : !open ? 'Lessons are being written'
      : k === 'now' ? `Gear ${Math.min(5, g.gear + 1)}, tonight’s lesson is here` : g.gear ? `Gear ${g.gear} of 5 done` : 'Starts at gear 1';
    return `<a class="road-row" href="#/section/${s.id}"><span class="stop ${k}" aria-hidden="true">${face}</span>
      <span><span class="stop-label" data-share="s-${s.id}">${esc(s.title)}</span><span class="k-small">${sub}</span></span></a>`;
  };
  shell(view, 'course', `
  <header class="greet"><h1>Course</h1><p class="lead">${c.sections.length} skills in ${c.tracks.length} tracks. Each skill has five gears, and most end with a line for your resume.</p></header>
  ${c.tracks.map(t => {
    const secs = c.sections.filter(s => s.track === t.id); const gears = secs.reduce((a, s) => a + st.gears[s.id].gear, 0);
    return `<section class="trk" data-track="${t.id}" aria-labelledby="trk-${t.id}">
      <div class="trk-band">${emblem(t.id, Math.round(gears / Math.max(1, secs.length)))}<div><h2 class="k-h2" id="trk-${t.id}">${esc(t.title)}</h2>
        <p>${plural(secs.length, 'skill')}, ${plural(gears, 'gear')} of ${secs.length * 5} done</p></div></div>
      <div class="road">${secs.map(stop).join('')}</div>
    </section>`; }).join('')}`);
}

// ---------- Skill: the five gears as stops on the road ----------
export function section(view, c, st, id) {
  const s = c.sectionIndex[id]; if (!s) return go('#/course');
  const t = c.trackIndex[s.track]; const g = st.gears[id];
  const seen = sinceLastVisit(id, g.gear);   // gears finished since you last looked: the road draws on to the next stop
  const gearRow = gr => {
    const lessons = (gr.lessons || []).map(lid => c.lessonIndex[lid]).filter(Boolean);
    const unlocked = gr.n <= g.gear + 1; const done = gr.n <= g.gear; const cap = gr.n === 5;
    const k = cap ? 'cap' : done ? 'done' : unlocked ? (lessons.length ? 'now' : 'open') : 'later';
    const face = cap ? (g.plate ? ICON.check : '5') : done ? ICON.check : k === 'later' ? '' : `<span class="k-num">${gr.n}</span>`;
    const status = cap ? (g.plate ? 'Done. The plate is yours.' : g.gear >= 4 ? 'Open now' : 'Opens after gear 4')
      : done ? 'Done' : !unlocked ? `Opens after gear ${gr.n - 1}` : lessons.length ? `${lessons.filter(l => st.lessonsDone.has(l.id)).length} of ${plural(lessons.length, 'lesson')} done` : 'Lessons for this gear are being written';
    const body = cap ? `<p class="sk-cap">${esc(gr.capstone)}</p><a class="key${g.gear >= 4 && !g.plate ? ' primary' : ''}" href="#/capstone/${id}">${g.plate ? 'See your capstone' : 'Read the capstone brief'}</a>`
      : lessons.length && unlocked ? `<ul class="lessons">${lessons.map(l => `<li><a href="#/lesson/${l.id}" class="${st.lessonsDone.has(l.id) ? 'done' : ''}">
          <span class="status">${st.lessonsDone.has(l.id) ? icon.check : ''}</span><span class="l-title" data-share="l-${l.id}">${esc(l.title)}</span><span class="mins">${l.minutes} min</span>${icon.chev}</a></li>`).join('')}</ul>
        ${gr.n > g.gear && gr.test ? `<div class="sk-test"><a class="key" href="#/test/${id}/${gr.n}">${ICON.flag}<span>Take the gear ${gr.n} test</span></a><p class="k-small">Already know this? Pass at 80% to skip ahead. One try a day.</p></div>` : ''}` : '';
    const fresh = g.gear > seen ? (gr.n > seen && gr.n <= g.gear ? ' just-done' : gr.n === g.gear + 1 ? ' just-open' : '') : '';
    const link = g.gear > seen && gr.n === g.gear && g.gear < 5 ? '<i class="sk-link" aria-hidden="true"></i>' : '';
    return `<li class="sk-gear${k === 'later' ? ' is-later' : ''}${fresh}">${link}<span class="stop ${k}" aria-hidden="true">${face}</span>
      <div class="sk-g"><h2 class="k-h3">${cap ? 'Capstone' : `Gear ${gr.n}: ${esc(gr.title)}`}</h2><p class="k-small">${status}</p>${body}</div></li>`;
  };
  shell(view, 'course', `
  <a class="back" href="#/course">${icon.back}<span>Course</span></a>
  <section class="sk-head" data-track="${s.track}">
    <div class="tn-band"><p>${esc(t.title)}</p><p class="tn-gear">${g.gear ? `Gear ${g.gear} of 5 done` : 'Not started'}</p></div>
    <div class="sk-body">
      <div class="gate-plate">${shifter(g.gear, 'var(--t-acc)', 'lg', g.service)}</div>
      <div class="sk-info"><h1 data-share="s-${id}">${esc(s.title)}</h1>
        ${s.resume ? `<p class="k-small">${g.plate ? 'Earned. This line is yours:' : 'Finish gear 5 and this line goes on your resume:'}</p>
        <p class="numplate${g.plate ? ' won' : ''}">${esc(s.resume)}</p>` : `<p class="k-small">${esc(s.note || '')}</p>`}</div>
      ${art(id)}
    </div>
  </section>
  <ol class="sk-road" data-track="${s.track}">${s.gears.map(gearRow).join('')}</ol>`);
}

// ---------- Capstone: a real piece of work, checked against what finished looks like ----------
const CAP_CHECKS = ['It answers one real question, stated in the first line.', 'Someone else could rerun it from your files.',
  'A short summary says what you found and what you would do next.', 'You could walk through it out loud in five minutes.'];
export function capstone(view, c, st, id, earned = false) {
  const s = c.sectionIndex[id]; if (!s) return go('#/course');
  const g = st.gears[id]; const gr = s.gears.find(x => x.n === 5) || {};
  const rec = S.allEvents().filter(e => e.type === 'capstone' && e.section === id).sort((a, b) => a.t - b.t)[0];
  const open = g.gear >= 4;
  const head = `<a class="back" href="#/section/${id}">${icon.back}<span>${esc(s.title)}</span></a>
  <section class="sk-head cap-head" data-track="${s.track}"><div class="tn-band"><p>Capstone</p><p class="tn-gear">Gear 5</p></div>
    <div class="cap-body"><h1>${esc(gr.capstone || s.title)}</h1>
      ${s.resume ? `<p class="numplate${rec ? ' won' : ''}">${esc(s.resume)}</p>` : ''}</div></section>`;
  if (rec) {
    shell(view, 'course', `${head}${earned ? gearUp(c, id, 4, 5) : ''}
      <section class="cap-done"><h2 class="k-h2">Done on ${esc(whenOf(rec))}</h2>
        ${rec.link ? `<p><b>Where it lives:</b> ${esc(rec.link)}</p>` : ''}${rec.text ? `<p class="log-text">${esc(rec.text)}</p>` : ''}
        <p class="k-small">${s.resume ? 'The line above is earned. Put it on your resume with a link to the work.' : 'This skill has no resume line; the work itself is the proof.'}</p></section>`);
    return;
  }
  shell(view, 'course', `${head}
    ${open ? '' : `<p class="service">This opens after gear 4. You have finished ${plural(g.gear, 'gear')} so far, so read the brief now and plan the work.</p>`}
    <form class="cap-form" novalidate>
      <fieldset class="rubric"><legend>What finished looks like</legend>
        ${CAP_CHECKS.map((x, i) => `<label><input type="checkbox" name="c${i}"${open ? '' : ' disabled'}> ${esc(x)}</label>`).join('')}</fieldset>
      <label class="field"><span>Where the work lives</span><input type="text" name="link" autocomplete="off" placeholder="A link, or the file name in your OneDrive"${open ? '' : ' disabled'}></label>
      <label class="field"><span>Your summary, two to five lines</span><textarea name="text" rows="4"${open ? '' : ' disabled'}></textarea></label>
      <p class="warn" aria-live="polite"></p>
      <button class="key primary wide" type="submit"${open ? '' : ' disabled'}>Mark the capstone done</button>
    </form>`);
  const f = $('.cap-form', view);
  f.onsubmit = e => {
    e.preventDefault(); if (!open) return;
    const warn = $('.warn', f); const link = f.link.value.trim(), text = f.text.value.trim();
    if (CAP_CHECKS.some((_, i) => !f[`c${i}`].checked)) { warn.textContent = 'Tick all four checks first. If one isn’t true yet, the work isn’t finished.'; return; }
    if (!link) { warn.textContent = 'Add where the work lives, so you can show it later.'; return; }
    S.log('capstone', { section: id, link: link.slice(0, 500), text: text.slice(0, 4000) });
    capstone(view, c, S.derive(c), id, true); fillArt(view); view.querySelector('.cap-head')?.classList.add('just-earned');
  };
}

// ---------- player (lessons, reviews, gear tests, Track Day) ----------
let sqlDb = null;
async function getDb() {
  if (sqlDb) return sqlDb;
  const SQL = await window.initSqlJs({ locateFile: f => `vendor/${f}` });
  const buf = await (await fetch('content/db/pitstop.db')).arrayBuffer();
  sqlDb = new SQL.Database(new Uint8Array(buf)); return sqlDb;
}

/** Where you stopped in a quiz, kept for 14 days so leaving part-way never throws the lesson away. */
const placeKey = id => `shift.place.${id}`;
export function savedPlace(id, n) {
  try { const p = JSON.parse(localStorage.getItem(placeKey(id))); return p && p.n === n && p.i > 0 && p.i < n && Date.now() - p.t < 14 * 864e5 ? p : null; } catch { return null; }
}

async function player(view, { track = null, steps, mode, onAnswer, onDone, exitTo = '#/', saveAs = null }) {
  let i = 0, earned = 0; const results = [];
  let resumed = false; const p = saveAs && savedPlace(saveAs, steps.length);
  if (p) { i = p.i; earned = p.earned || 0; for (const r of p.results || []) if (steps[r.k]) results.push({ step: steps[r.k], correct: !!r.correct }); resumed = true; }
  const keep = () => { if (saveAs) try { localStorage.setItem(placeKey(saveAs), JSON.stringify({ i, n: steps.length, earned, t: Date.now(), results: results.map(r => ({ k: steps.indexOf(r.step), correct: !!r.correct })) })); } catch { } };
  const forget = () => { if (saveAs) localStorage.removeItem(placeKey(saveAs)); };
  // quiz progress is always action blue, whatever the track; the track colours only the kicker and drawings
  view.innerHTML = `<div class="player"${track ? ` data-track="${track}"` : ''}>
    <header class="p-top"><a class="icon-btn" href="${exitTo}" aria-label="Leave">${icon.close}</a>
      <div class="prog" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="${steps.length}">${steps.map(() => '<i></i>').join('')}</div>
      <button class="icon-btn pad-btn" type="button" aria-label="Scratchpad">${icon.pen}</button></header>
    <div class="p-body"></div>
    <footer class="p-foot k-bar"></footer>
    <p class="sr-only" role="status" aria-live="polite"></p></div>`;
  const root = $('.player', view), body = $('.p-body', root), foot = $('.p-foot', root);
  const advance = () => swapCard(() => { i++; show(); });
  const pad = mountScratch(root, $('.pad-btn', root), foot);   // rough paper for working things out; never saved   // the answered card slides away, the next slides in
  const say = $('[role=status]', root);

  const show = () => {
    root.querySelectorAll('.prog i').forEach((t, k) => t.className = k < i ? 'on' : k === i ? 'now' : '');
    $('.prog', root).setAttribute('aria-valuenow', i);
    foot.classList.remove('is-ok', 'is-bad');
    if (i >= steps.length) { pad.close(); $('.pad-btn', root).hidden = true; return finish(); }
    pad.reset(); keep();
    const step = steps[i]; let tries = 0, conf = null;
    const act = Activities[step.type](step, { db: getDb, finish: r => record(step, r, true) });
    body.innerHTML = (resumed ? `<p class="resume-note">Picked up at question ${i + 1} of ${steps.length}. <button class="linkish" type="button">Start over</button></p>` : '')
      + `<p class="p-count">Question ${i + 1} of ${steps.length}${step.kicker ? `<span class="p-kick">${esc(step.kicker)}</span>` : ''}</p>`;
    if (resumed) { $('.resume-note button', body).onclick = () => { forget(); i = 0; earned = 0; results.length = 0; resumed = false; show(); }; resumed = false; }
    body.append(act.el); window.scrollTo(0, 0);
    act.el.setAttribute('tabindex', '-1'); if (i > 0) act.el.focus({ preventScroll: true });   // screen readers start at the new question
    if (step.type === 'read') { foot.innerHTML = `<button class="key primary wide" type="button">Continue</button>`; foot.firstChild.onclick = advance; return; }
    if (act.selfPaced) { foot.innerHTML = ''; return; }
    const askConf = step.confidence !== false && mode !== 'trackday';
    const ask = () => {
      foot.classList.remove('is-ok', 'is-bad');
      foot.innerHTML = `${askConf ? `<div class="seg" role="radiogroup" aria-label="How sure are you?"><span class="seg-lab">How sure are you?</span><div class="seg-row">${['sure', 'unsure', 'guess'].map(k =>
        `<button type="button" data-c="${k}" role="radio" aria-checked="${conf === k}">${{ sure: 'Sure', unsure: 'Unsure', guess: 'Guessing' }[k]}</button>`).join('')}</div></div>` : ''}
        <p class="warn" aria-live="polite"></p><button class="key primary wide check" type="button">Check</button>`;
      foot.querySelectorAll('.seg button').forEach(b => b.onclick = () => { conf = b.dataset.c; foot.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-checked', String(x === b))); });
      const warn = $('.warn', foot), check = $('.check', foot); let busy = false;
      check.onclick = async () => {
        if (busy) return;                     // a double tap must not count as two tries
        if (askConf && !conf && tries === 0) { warn.textContent = 'Pick how sure you are first. It decides when this comes back for review.'; return; }
        busy = true; let r;
        try { r = await act.check(); }
        catch (e) {   // a step throws plain(message) when it can't mark yet (activities.js); other errors get a general line. Neither counts as a try.
          if (!e?.plain) console.warn(e);
          warn.textContent = e?.plain ? e.message : 'This answer couldn’t be checked. Reload the page, then try again.'; return;
        } finally { busy = false; }
        if (!r || r.notYet) { warn.textContent = r?.notYet || 'Answer the question first.'; return; }   // no grade, so no try used
        tries++; check.disabled = true;
        const final = r.correct || tries >= 2 || mode !== 'lesson';
        if (final) record(step, { ...r, conf, firstTry: tries === 1 }, false);
        verdict(step, act, r, final);
      };
    };
    // the verdict replaces the bar in place: state colour, title, explanation, and the one next key
    const verdict = (step, act, r, final) => {
      const title = r.correct ? (conf === 'guess' ? 'Correct, and worth a second look' : 'Correct') : final ? (conf === 'sure' ? 'Surprise: you were sure' : 'Not this time') : 'Not quite';
      const text = mode === 'test' ? (r.correct ? '' : '<p>The topics to revisit are listed at the end.</p>') : final
        ? `${!r.correct && r.note ? `<p class="v-note">${esc(r.note)}</p>` : ''}${!r.correct && conf === 'sure' ? '<p>Confident mistakes are the most useful kind. This card comes back first.</p>' : ''}${step.explain ? md(step.explain) : ''}`
        : `<p>Have another go.</p>${step.hint ? md(step.hint) : ''}`;
      if (final && mode !== 'test') act.reveal?.(r);
      if (!final) act.retry?.();
      if (final) act.el.querySelectorAll('button, input, textarea').forEach(x => x.disabled = true);
      foot.classList.add(r.correct ? 'is-ok' : 'is-bad');
      foot.innerHTML = `<div class="verdict"><span class="v-ico">${r.correct ? ICON.check : ICON.cross}</span><p class="v-title">${title}</p><div class="v-text">${text}</div><span class="v-dial">${dial(r.correct ? 'high' : final ? 'low' : 'mid', 's48')}</span></div>
        <button class="key ${r.correct ? 'ok' : 'bad'} wide" type="button">${final ? 'Continue' : 'Try again'}</button>`;
      fillArt(foot);
      const spoken = `${title}. ${$('.v-text', foot).textContent.trim()}`;   // read now: a fast tap on Continue replaces the bar
      say.textContent = ''; setTimeout(() => { say.textContent = spoken; }, 60);
      const next = $('.key', foot); next.focus({ preventScroll: true });
      next.onclick = () => {
        if (final) { advance(); return; }
        ask();
        (act.el.querySelector('[aria-checked=true]:not(:disabled)') || act.focus || act.el.querySelector('button:not(:disabled), input, textarea'))?.focus();   // back to your answer
      };
    };
    ask();
  };
  const record = (step, r, go) => {
    results.push({ step, ...r });
    earned += (onAnswer && onAnswer(step, r)) || 0;
    if (go) advance();
  };
  const finish = () => { forget(); foot.innerHTML = ''; foot.classList.remove('k-bar'); onDone({ results, earned, body, foot }); fillArt(root); };
  show();
}

/** The finish screen tells the truth about the score: 80% and up, 50 to 79%, under 50%. No confetti for routine work. */
const bandOf = (right, total) => !total ? null : right / total >= 0.8 ? 'high' : right / total >= 0.5 ? 'mid' : 'low';
function doneScreen(body, foot, { kicker, title, right = null, total = 0, results = null, fuel = null, fuelNote = '', message = '', lines = '', extra = '', next, track = null, drawing = '' }) {
  const band = right === null ? null : bandOf(right, total);
  const dots = results ? `<ol class="fin-dots" aria-hidden="true">${results.map((r, k) => `<li style="--k:${k}" class="${r.correct ? 'ok' : 'bad'}">${r.correct ? ICON.check : ICON.cross}</li>`).join('')}</ol>` : '';
  body.innerHTML = `<div class="fin"${band ? ` data-band="${band}"` : ''}${track ? ` data-track="${track}"` : ''}>
    <div class="fin-top">${band ? dial(band) : drawing}<div><p class="fin-kick">${kicker}</p><h1 class="k-h1">${esc(title)}</h1></div></div>
    ${band ? `<div class="fin-score"><p class="fin-num"><b class="k-num">${right}</b><span> of ${total} right</span></p>${dots}</div>` : ''}
    ${message ? `<p class="fin-msg">${message}</p>` : ''}
    ${fuel !== null ? `<p class="fin-fuel"><span class="fuel-chip">${icon.fuel}<b class="k-num">+${fuel}</b> fuel</span>${fuelNote ? `<span class="k-small">${fuelNote}</span>` : ''}</p>` : ''}
    ${lines}${extra}</div>`;
  foot.innerHTML = next;
  const num = body.querySelector('.fin-num b'); if (num) countUp(num);
}

/** The milestone moment: a gear finished. The knob travels the gate into the new gear as the score finishes counting. */
function gearUp(c, sec, from, to) {
  const s = c.sectionIndex[sec]; if (!s || to <= from) return '';
  const next = to === 5 ? 'The whole skill is finished.' : to === 4 ? 'Gear 5, the capstone, is open.' : `Gear ${to + 1} is open.`;
  return `<section class="gear-up" data-track="${s.track}"><div class="gate-plate">${shifter(to, 'var(--t-acc)', 'lg', false, from)}</div>
    <div><p class="fin-kick">${esc(s.title)}</p><h2 class="k-h2">${to === 5 ? 'Gear 5. The plate is yours.' : `Gear ${to} done`}</h2><p class="k-small">${next}</p></div></section>`;
}

const PRETEST = 'Try it before the lesson';
const quizSteps = L => L.steps.filter(s => s.type !== 'read').map(s => s.kicker === PRETEST ? { ...s, kicker: 'Check yourself' } : s);

export async function lesson(view, c, st, id, sub) {
  let L; try { L = await loadLesson(id); } catch (e) { shell(view, 'course', `<p class="err">${esc(e.message)}. <a href="#/">Back to Today</a></p>`); return; }
  const t = trackOf(c, L.section);
  if (sub !== 'quiz') return studyPage(view, c, st, L, t);
  const steps = quizSteps(L);
  await player(view, {
    track: t.id, steps, mode: 'lesson', exitTo: `#/lesson/${id}`, saveAs: `lesson:${id}`,
    onAnswer: (step, r) => { S.log('answer', { lesson: id, step: L.steps.findIndex(x => x.prompt === step.prompt), correct: !!r.correct, conf: r.conf || null, firstTry: r.firstTry !== false, self: r.self || null, ...written(step, r) }); return r.correct ? (r.firstTry === false ? S.FUEL.retry : S.FUEL.firstTry) : 0; },
    onDone: ({ results, body, foot }) => {
      const first = !st.lessonsDone.has(id); S.log('lesson_done', { lesson: id });
      const after = S.derive(c); const right = results.filter(r => r.correct).length, total = results.length; const gained = after.fuel - st.fuel;   // what the log actually paid
      const up = L.section && st.gears[L.section] ? gearUp(c, L.section, st.gears[L.section].gear, after.gears[L.section].gear) : '';
      const band = bandOf(right, total);
      const missed = results.filter(r => !r.correct).map(r => plainText(r.step.prompt)).filter(Boolean);
      const message = band === 'high' ? `That held up. You can now ${esc(L.resume)}. Write your pit notes while it is fresh; tomorrow’s warm-up checks it stuck.`
        : band === 'mid' ? `Most of it landed. The ${plural(total - right, 'question')} you missed ${total - right === 1 ? 'comes' : 'come'} back first in your warm-up, so you will see ${total - right === 1 ? 'it' : 'them'} again soon.`
        : `Fewer than half landed, which means the study page needs another pass before this sticks. Reread it, then retake the quiz. Retakes are practice and cost nothing.`;
      const pit = `<section class="pit"><h2 class="k-h3">${icon.pen}Pit notes, 5 to 10 minutes</h2><ol><li>Open the note sheet in Notability and write everything you remember, without looking.</li><li>Reopen the study notes and fix the gaps in a different colour.</li><li>Answer the cue questions on the left.</li></ol></section>`;
      const revisit = missed.length ? `<section class="fin-miss"><h2 class="k-h3">To look at again</h2><ul>${missed.map(m => `<li>${esc(m.length > 110 ? m.slice(0, 107) + '…' : m)}</li>`).join('')}</ul></section>` : '';
      const notesKey = (primary) => `<a class="key ${primary ? 'primary ' : ''}wide" href="notes/${id}.pdf" target="_blank" rel="noopener">Open pit notes (5–10 min)</a>`;
      doneScreen(body, foot, {
        kicker: band === 'low' ? 'Quiz done' : 'Quiz complete', title: L.title, right, total, results, track: t.id, drawing: art(L.section, 's48'),
        fuel: first ? gained : null, fuelNote: first ? '' : '', message: message + (first ? '' : ' This was a replay, so it earns no fuel.'),
        extra: up + (band === 'low' ? revisit + pit : pit + revisit),
        next: band === 'low' ? `<a class="key primary wide" href="#/lesson/${id}">Reread the study page</a>${notesKey(false)}<a class="quiet foot-link" href="#/">Back to Today</a>`
          : `${notesKey(true)}<a class="quiet foot-link" href="#/">Back to Today</a>`
      });
    }
  });
}

/** Written answers are kept with their question, so the Logbook can show them later. */
const plainText = s => String(s || '').replace(/[*`#>]/g, '').replace(/\s+/g, ' ').trim();
const written = (step, r) => (r.text && r.text.trim() ? { text: r.text.slice(0, 4000), prompt: plainText(step.prompt).slice(0, 300) } : {});

const sourcesList = list => `<ol class="sources">${list.map(x => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><span class="src-by">${esc(x.by)}</span>${x.use ? `<span class="src-use">${esc(x.use)}</span>` : ''}</li>`).join('')}</ol>`;

/** Study first: the full explanation, worked examples, common mistakes, key terms and the best sources, then the quiz. */
function studyPage(view, c, st, L, t) {
  const sec = c.sectionIndex[L.section]; const S2 = L.study || {};
  const reads = L.steps.filter(s => s.type === 'read').map(s => `<section class="st-part">${s.figure || ''}${md(s.md)}</section>`).join('');
  const n = quizSteps(L).length; const studied = st.lessonsDone.has(L.id); const place = savedPlace(`lesson:${L.id}`, n);
  view.innerHTML = `<div class="player study" data-track="${L.section ? sec.track : ''}">
    <header class="p-top"><a class="icon-btn" href="#/section/${L.section}" aria-label="Back to ${esc(sec.title)}">${icon.back}</a>
      <p class="st-crumb">${esc(sec.title)}</p></header>
    <article class="p-body st-body">
      <header class="st-head"><div><p class="st-kick">Gear ${L.gear}. Study first, then a ${n}-question quiz</p><h1 data-share="l-${L.id}">${esc(L.title)}</h1></div>${art(L.section)}</header>
      <p class="st-goal"><b>By the end you can</b> ${esc(L.resume)}.</p>
      ${S2.intro ? `<section class="st-part">${md(S2.intro)}</section>` : ''}
      ${reads}
      ${S2.mistakes ? `<section class="st-part st-box"><h2>Common mistakes</h2>${md(S2.mistakes)}</section>` : ''}
      ${S2.terms ? `<section class="st-part"><h2>Key terms</h2><dl class="terms">${S2.terms.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${md(v)}</dd></div>`).join('')}</dl></section>` : ''}
      ${S2.sources?.length ? `<section class="st-part"><h2>Go deeper</h2>${sourcesList(S2.sources)}</section>` : ''}
      <section class="st-part st-cues"><h2>Before the quiz, answer these in your head</h2><ol class="cue-list">${L.cues.map(q => `<li>${esc(q)}</li>`).join('')}</ol></section>
    </article>
    <footer class="p-foot k-bar"><div class="st-actions"><a class="key" href="notes/${L.id}.pdf" target="_blank" rel="noopener">${icon.pen}<span>Note sheet</span></a><a class="key primary go-quiz" href="#/lesson/${L.id}/quiz">${place ? `Resume the quiz (question ${place.i + 1} of ${n})` : studied ? 'Retake the quiz' : 'Start the quiz'}</a></div></footer>
  </div>`;
  $('.go-quiz', view).addEventListener('click', () => S.log('study', { lesson: L.id }));
  window.scrollTo(0, 0);
}

export async function review(view, c, st, params) {
  const max = Number(params.get('n')) || 15; const then = params.get('then');
  const bySec = {}; [...st.due].sort((a, b) => a.due - b.due).forEach(x => (bySec[x.section] ||= []).push(x));
  const queue = []; const lanes = Object.values(bySec);
  while (queue.length < max && lanes.some(l => l.length)) for (const l of lanes) if (l.length && queue.length < max) queue.push(l.shift());
  if (!queue.length) { if (then) return go(then); shell(view, 'today', `<header class="greet"><h1>Warm-up</h1><p class="lead">No cards are due. Finish a lesson and its cards join your warm-up.</p></header>`); return; }
  await player(view, {
    mode: 'review', steps: queue.map(x => ({ ...x.q, kicker: c.sectionIndex[x.section].title, _card: x.id })),
    onAnswer: (step, r) => { const rating = !r.correct ? 1 : r.conf === 'sure' ? 3 : 2; S.log('review', { card: step._card, rating, correct: !!r.correct, conf: r.conf || null }); return rating >= 3 ? S.FUEL.review : 0; },
    onDone: ({ results, earned, body, foot }) => {
      const right = results.filter(r => r.correct).length; const surprises = results.filter(r => !r.correct && r.conf === 'sure').length;
      doneScreen(body, foot, { kicker: 'Warm-up done', title: 'Cards reviewed', right, total: results.length, results, fuel: earned,
        message: `${surprises ? `${plural(surprises, 'confident mistake')} will come back soon. ` : ''}Hard cards return sooner and easy ones wait longer. That spacing is what makes them stick.`,
        next: then ? `<a class="key primary wide" href="${then}">Continue to the lesson</a>` : `<a class="key primary wide" href="#/">Back to Today</a>` });
    }
  });
}

export async function gearTest(view, c, st, sec, n) {
  const s = c.sectionIndex[sec]; n = Number(n); const gr = s && s.gears.find(g => g.n === n); if (!gr || !gr.lessons) return go('#/course');
  const back = `<a class="key primary wide" href="#/section/${sec}">Back to ${esc(s.title)}</a>`;
  const topics = ids => `<ul class="lessons">${ids.map(id => c.lessonIndex[id]).filter(Boolean).map(l =>
    `<li><a href="#/lesson/${l.id}"><span class="status"></span><span class="l-title" data-share="l-${l.id}">${esc(l.title)}</span><span class="mins">${l.minutes} min</span>${icon.chev}</a></li>`).join('')}</ul>`;
  const today = S.dayKey(Date.now());
  if (S.allEvents().some(e => e.type === 'gear_test' && e.section === sec && e.gear === n && !e.passed && S.dayKey(e.t) === today)) {
    shell(view, 'course', `<a class="back" href="#/section/${sec}">${icon.back}<span>${esc(s.title)}</span></a>
      <header class="greet"><h1>Gear ${n} test</h1><p class="lead">You’ve had today’s try. The test opens again tomorrow. These lessons cover everything it asks:</p></header>
      ${topics(gr.lessons)}`);
    return;
  }
  // applied questions written for the test, kept apart from the review cards
  const steps = (gr.test || gr.lessons.flatMap(lid => c.lessonIndex[lid].cards || [])).map(q => ({ ...q, confidence: false }));
  await player(view, {
    track: s.track, steps, mode: 'test', exitTo: `#/section/${sec}`, onAnswer: () => 0,
    onDone: ({ results, body, foot }) => {
      const right = results.filter(r => r.correct).length; const passed = right / results.length >= 0.8;
      S.log('gear_test', { section: sec, gear: n, score: right, of: results.length, passed, lessons: gr.lessons });
      const after = S.derive(c); const gained = after.fuel - st.fuel;
      const missed = [...new Set(results.filter(r => !r.correct).map(r => r.step.lesson).filter(Boolean))];
      doneScreen(body, foot, { kicker: `Gear ${n} test`, title: passed ? 'Passed' : 'Not yet', right, total: results.length, results, track: s.track,
        fuel: passed && gained > 0 ? gained : null,
        message: passed ? 'Gear unlocked. Its cards join your reviews.' : 'You need 80% to skip ahead. The test opens again tomorrow; the lessons below cover what it asked.',
        extra: gearUp(c, sec, st.gears[sec].gear, after.gears[sec].gear) + (missed.length ? `<section class="fin-miss"><h2 class="k-h3">Topics to revisit</h2>${topics(missed)}</section>` : ''),
        next: back });
    }
  });
}

export async function trackday(view, c, st, id) {
  const td = c.trackdays.find(x => x.id === id); if (!td) return go('#/');
  await player(view, {
    track: 'think', steps: td.steps, mode: 'trackday',
    onAnswer: (step, r) => { S.log('answer', { trackday: id, step: td.steps.indexOf(step), correct: !!r.correct, self: r.self || null, ...written(step, r) }); return 0; },
    onDone: ({ body, foot }) => {
      S.log('trackday', { trackday: id }); const gained = S.derive(c).fuel - st.fuel;
      doneScreen(body, foot, { kicker: 'Track Day', title: 'Round recorded', track: 'think', fuel: Math.max(0, gained), fuelNote: gained > 0 ? '' : 'Track Day fuel is paid on the first round; repeats are practice.',
        message: 'Your answers are saved with your progress. For detailed feedback, use “Copy for feedback” on each spoken answer and paste it into the Claude app.',
        extra: td.sources?.length ? `<section class="pit"><h2 class="k-h3">Go deeper</h2>${sourcesList(td.sources)}</section>` : '',
        next: `<a class="key primary wide" href="#/">Back to Today</a>` });
    }
  });
}

// ---------- Notes ----------
export function notes(view, c, st) {
  shell(view, 'notes', `<header class="greet"><h1>Note sheets</h1><p class="lead">One A4 sheet per lesson. Open it, tap Share, then Notability. Write from memory first, then fix the gaps in another colour.</p></header>
    ${c.tracks.map(t => { const ls = c.lessons.filter(l => c.sectionIndex[l.section].track === t.id); return ls.length ? `<section class="trk" data-track="${t.id}"><div class="trk-band trk-band-sm"><h2 class="k-h3">${esc(t.title)}</h2><p>${plural(ls.length, 'sheet')}</p></div><ul class="lessons">${ls.map(l =>
      `<li><a href="notes/${l.id}.pdf" target="_blank" rel="noopener" class="${st.lessonsDone.has(l.id) ? 'done' : ''}"><span class="status">${st.lessonsDone.has(l.id) ? icon.check : ''}</span><span class="l-title">${esc(l.title)}</span><span class="mins">PDF</span>${icon.chev}</a></li>`).join('')}</ul></section>` : ''; }).join('')}`);
}

// ---------- Garage: sync, backup, reminder ----------
export function garage(view, c, st) {
  const sync = Sync.status();
  shell(view, 'garage', `<header class="greet"><h1>Garage</h1><p class="lead">Sync, backups and your daily reminder.</p></header>
  <section class="card set"><h2>OneDrive sync</h2><p>${esc(sync.text)}</p>
    ${sync.configured ? (sync.signedIn ? `<div class="row"><button class="btn" id="syncNow" type="button">Sync now</button><button class="btn ghost" id="signOut" type="button">Sign out</button></div>` : `<button class="btn" id="signIn" type="button">Sign in with Microsoft</button>`) : ''}</section>
  <section class="card set"><h2>Logbook</h2><p>${(() => { const k = logEntries().length; return k ? `${plural(k, 'written answer')} from lessons and Track Days, newest first. Export them as a Markdown file for your story bank.` : 'Your written answers from lessons and Track Days will collect here.'; })()}</p>
    <a class="btn ghost" href="#/logbook">Open the logbook</a></section>
  <section class="card set"><h2>Backup file</h2><p>Save all your progress to a file, or load one from another device. Loading merges; nothing is overwritten.</p>
    <div class="row"><button class="btn ghost" id="exp" type="button">Save backup file</button><label class="btn ghost">Load backup file<input type="file" accept="application/json,.json" id="imp" hidden></label></div><p class="warn" id="impMsg" aria-live="polite"></p></section>
  <section class="card set"><h2>Daily reminder</h2><p>Adds a repeating 9:15 PM calendar event with an alert. It syncs to your iPhone, iPad and Mac.</p>
    <button class="btn ghost" id="ics" type="button">Add reminder to Calendar</button></section>
  <section class="card set"><h2>Your numbers</h2>
    <dl class="nums"><div><dt>Lessons finished</dt><dd>${st.lessonsDone.size}</dd></div><div><dt>Review cards</dt><dd>${st.cards.length}</dd></div><div><dt>Best run</dt><dd>${plural(st.best, 'day')}</dd></div><div><dt>Total fuel</dt><dd>${st.fuel.toLocaleString('en-IN')}</dd></div></dl></section>`);
  $('#syncNow')?.addEventListener('click', async e => { e.target.textContent = 'Syncing…'; const r = await Sync.syncNow(); e.target.textContent = r.ok ? `Synced, ${plural(r.added, 'new event')}` : r.error; });
  $('#signIn')?.addEventListener('click', () => Sync.signIn());
  $('#signOut')?.addEventListener('click', () => Sync.signOut());
  $('#exp').onclick = () => download(`shift-backup-${S.dayKey(Date.now())}.json`, JSON.stringify({ app: 'shift', v: 1, events: S.allEvents() }), 'application/json');
  $('#imp').onchange = async e => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      if (!d || d.app !== 'shift' || !Array.isArray(d.events)) throw new Error('not shift');
      const n = S.merge(d.events); $('#impMsg').textContent = `Loaded. ${plural(n, 'new event')} merged.`;
    }
    catch { $('#impMsg').textContent = 'That file isn’t a SHIFT backup.'; }
  };
  $('#ics').onclick = () => download('shift-reminder.ics', ics(), 'text/calendar');
}

// ---------- Logbook: everything you wrote, readable again ----------
const logEntries = () => S.allEvents().filter(e => (e.type === 'answer' || e.type === 'capstone') && typeof e.text === 'string' && e.text.trim()).sort((a, b) => b.t - a.t);
const sourceOf = (c, e) => e.type === 'capstone' ? `Capstone: ${c.sectionIndex[e.section]?.title || e.section}` : e.lesson ? (c.lessonIndex[e.lesson]?.title || 'Lesson') : e.trackday ? `Track Day: ${c.trackdays.find(t => t.id === e.trackday)?.title || e.trackday}` : 'Practice';
const GRADE = { got: 'Got it', partly: 'Partly', missed: 'Missed it' };
const selfOf = e => GRADE[e.self] || e.self;
const whenOf = e => new Date(e.t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function logbook(view, c, st) {
  const list = logEntries();
  shell(view, 'garage', `<a class="back" href="#/garage">${icon.back}<span>Garage</span></a>
  <header class="greet"><h1>Logbook</h1><p class="lead">${list.length ? `${plural(list.length, 'written answer')}, newest first.` : 'Nothing written yet. Answers you type in lessons and Track Days collect here.'}</p></header>
  ${list.length ? `<p><button class="btn ghost" id="md" type="button">Export as Markdown</button></p>
  <ol class="log">${list.map(e => `<li class="log-entry"><p class="log-meta"><span>${esc(whenOf(e))}</span><span>${esc(sourceOf(c, e))}</span>${e.self ? `<span>${esc(selfOf(e))}</span>` : ''}</p>
    ${e.prompt ? `<p class="log-q">${esc(e.prompt)}</p>` : ''}<p class="log-text">${esc(e.text)}</p></li>`).join('')}</ol>` : ''}`);
  const b = view.querySelector('#md');
  if (b) b.onclick = () => download(`shift-logbook-${S.dayKey(Date.now())}.md`, '# SHIFT logbook\n\n' + list.map(e =>
    `## ${whenOf(e)}: ${sourceOf(c, e)}\n\n${e.prompt ? `**${e.prompt}**\n\n` : ''}${e.text.trim()}\n${e.self ? `\n_Self-score: ${selfOf(e)}_\n` : ''}`).join('\n'), 'text/markdown');
}

function download(name, text, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function ics() {
  const d = new Date(); if (d.getHours() >= 21) d.setDate(d.getDate() + 1);
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const url = location.href.split('#')[0];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SHIFT//EN', 'BEGIN:VEVENT', `UID:shift-daily-${ymd}@shift`, `DTSTAMP:${ymd}T000000Z`,
    `DTSTART;TZID=Asia/Kolkata:${ymd}T211500`, 'DURATION:PT40M', 'RRULE:FREQ=DAILY', 'SUMMARY:SHIFT: tonight’s lap',
    `DESCRIPTION:Warm-up\\, lesson\\, pit notes. ${url}`, `URL:${url}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Time for tonight’s lap', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
