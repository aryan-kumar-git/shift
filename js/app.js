import * as S from './store.js';
import { loadCourse, nextLesson } from './content.js';
import * as V from './views.js';
import * as Sync from './sync.js';
import { fillArt } from './ui.js';
import './press.js';

const view = document.getElementById('view');
let course;

/** Every screen is drawn inside a guard, so one unexpected error can never lock you out of your progress. */
async function route() {
  try { await draw(); }
  catch (err) {
    console.error(err);
    document.title = 'Something went wrong · SHIFT';
    view.innerHTML = `<div class="page"><h1 tabindex="-1">This screen didn’t open</h1>
      <p class="lead">Your progress is still saved on this device. Save a backup copy now, then go back to Today.</p>
      <p><button class="btn" id="rescue" type="button">Save a backup</button></p><p><a class="quiet" href="#/">Back to Today</a></p></div>`;
    document.getElementById('rescue').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'shift', v: 1, events: S.allEvents() })], { type: 'application/json' }));
      a.download = `shift-backup-${S.dayKey(Date.now())}.json`; a.click();
    };
    view.querySelector('h1').focus({ preventScroll: true });
  }
}

const TITLES = { home: 'Today', course: 'Course', notes: 'Notes', garage: 'Garage', logbook: 'Logbook', review: 'Warm-up', lap: 'Warm-up', test: 'Gear test' };
function titleFor(parts) {
  const k = parts[0] || 'home';
  if (k === 'section') return course.sectionIndex[parts[1]]?.title;
  if (k === 'capstone') { const x = course.sectionIndex[parts[1]]; return x && `Capstone: ${x.title}`; }
  if (k === 'lesson') { const l = course.lessonIndex[parts[1]]; return l && (parts[2] === 'quiz' ? `Quiz: ${l.title}` : l.title); }
  if (k === 'trackday') return course.trackdays.find(t => t.id === parts[1])?.title;
  return TITLES[k];
}

/** Screen transitions. Where you are going decides the direction: deeper slides in from the right, back from the
    left, tabs slide toward the tab you chose. Only navigation animates; a re-render of the same screen never does. */
const TABS = { home: 0, course: 1, notes: 2, garage: 3 };
const DEPTH = { home: 0, course: 0, notes: 0, garage: 0, section: 1, logbook: 1, capstone: 2, lesson: 2, review: 3, lap: 3, test: 3, trackday: 3 };
const placeOf = h => { const p = h.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean); const k = p[0] || 'home';
  return { k, depth: (DEPTH[k] ?? 1) + (k === 'lesson' && p[2] === 'quiz' ? 1 : 0), tab: TABS[k] }; };
let here = placeOf(location.hash), running = null, tapped = null;
const quiet = () => {};
// the link you tapped, so its title can travel into the next screen's heading
document.addEventListener('click', e => { tapped = e.target.closest?.('a[href^="#"]') || null; }, true);
const inView = el => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < innerHeight ? el : null; };
const SHARE = 'shift-share';
// a new screen opens at the top; going back returns you to where you were on that screen
const scrolls = new Map();
const place = (dir, hash) => { if (dir === 'back' && scrolls.has(hash)) window.scrollTo(0, scrolls.get(hash)); else if (dir) window.scrollTo(0, 0); };
let lastHash = location.hash;
function navigate() {
  const to = placeOf(location.hash), from = here; here = to;
  scrolls.set(lastHash, window.scrollY); const hash = lastHash = location.hash;
  const dir = to.depth > from.depth ? 'forward' : to.depth < from.depth ? 'back'
    : to.tab !== undefined && from.tab !== undefined && to.tab !== from.tab ? (to.tab > from.tab ? 'tab-right' : 'tab-left') : null;
  if (!dir || matchMedia('(prefers-reduced-motion: reduce)').matches) return route().then(() => place(dir, hash));
  if (document.startViewTransition) {
    // a quick second tap ends the first slide at once instead of letting the browser abort it
    running?.skipTransition();
    document.documentElement.dataset.nav = dir;
    // the tab you tapped lights up before the slide starts (the tab bar itself does not move)
    if (to.tab !== undefined) view.querySelectorAll('.tabs a.tab').forEach(a => {
      const on = placeOf(a.getAttribute('href')).k === to.k;
      a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    // shared title: forward from the row you tapped, back from this screen's heading
    let key = null;
    if (dir === 'forward' || dir === 'back') {
      const src = inView(dir === 'forward' ? (tapped?.getAttribute('href') === location.hash ? tapped.querySelector('[data-share]') : null) : view.querySelector('h1[data-share]'));
      if (src) { key = src.dataset.share; src.style.viewTransitionName = SHARE; }
    }
    tapped = null;
    const vt = running = document.startViewTransition(async () => {
      await route(); place(dir, hash);
      const dst = key && inView([...view.querySelectorAll('[data-share]')].find(e => e.dataset.share === key));
      if (dst) dst.style.viewTransitionName = SHARE;
    });
    vt.ready.catch(quiet);
    vt.finished.catch(quiet).then(() => {
      view.querySelectorAll('[data-share]').forEach(e => { e.style.viewTransitionName = ''; });
      if (running === vt) { running = null; delete document.documentElement.dataset.nav; }
    });
    return vt.updateCallbackDone.catch(quiet);
  }
  document.documentElement.dataset.nav = dir;
  // browsers without view transitions: the new screen still slides in
  return route().then(() => { place(dir, hash); view.removeAttribute('data-enter'); void view.offsetWidth; view.dataset.enter = dir; delete document.documentElement.dataset.nav; });
}

async function draw() {
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean); const params = new URLSearchParams(query);
  const st = S.derive(course);
  document.documentElement.dataset.screen = parts[0] || 'home';
  const t = titleFor(parts); document.title = t ? `${t} · SHIFT` : 'SHIFT';
  await screen(parts, params, st);
  fillArt(view);
  // screen readers: land on the new screen's heading (players move focus to the question themselves)
  const h = view.querySelector('.page h1');
  if (h && !view.querySelector('.player')) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}

function screen(parts, params, st) {
  switch (parts[0]) {
    case undefined: return V.home(view, course, st);
    case 'course': return V.courseMap(view, course, st);
    case 'section': return V.section(view, course, st, parts[1]);
    case 'capstone': return V.capstone(view, course, st, parts[1]);
    case 'lesson': return V.lesson(view, course, st, parts[1], parts[2]);
    case 'review': return V.review(view, course, st, params);
    case 'test': return V.gearTest(view, course, st, parts[1], parts[2]);
    case 'trackday': return V.trackday(view, course, st, parts[1]);
    case 'notes': return V.notes(view, course, st);
    case 'garage': return V.garage(view, course, st);
    case 'logbook': return V.logbook(view, course, st);
    case 'lap': {                         // tonight's lap: warm-up first (if anything is due), then the next lesson
      const next = nextLesson(course, st);
      const after = next ? `#/lesson/${next.id}` : '#/';
      if (st.due.length) return V.review(view, course, st, new URLSearchParams({ then: after }));
      location.replace(after); return;
    }
    default: location.hash = '#/';
  }
}

async function start() {
  try {
    course = await loadCourse();
  } catch {
    view.innerHTML = '<p class="pad err">The course couldn’t load. Check your connection and reopen SHIFT.</p>'; return;
  }
  await Sync.init();
  // re-render the home screen when progress changes (e.g. after a sync); players manage their own screens
  const full = document.createElement('p'); full.className = 'storage-full'; full.setAttribute('role', 'alert'); full.hidden = true;
  full.innerHTML = 'Storage on this device is full, so new answers can’t be saved. <a href="#/garage">Save a backup in Garage</a>.';
  document.body.append(full);
  S.onChange(() => { full.hidden = !S.storageFull(); Sync.soon(); if (!location.hash || location.hash === '#/') route(); });
  window.addEventListener('hashchange', navigate);
  route();
  // iOS web apps get no background sync: save locally first, then sync on open, on return to the app, and after each change
  const onHome = () => !location.hash || location.hash === '#/';
  const after = r => { if (((r.ok && r.added) || r.paused) && onHome()) route(); };   // new events, or a paused sync to mention
  Sync.syncNow().then(after);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') Sync.syncNow().then(after);
    else Sync.flush();
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
  navigator.storage?.persist?.();
}
// iPhone and iPad Safari only show :active press states when a touch listener exists
document.addEventListener('touchstart', () => {}, { passive: true });
// arrow keys move between options in any radio group (answer options, How sure are you?)
document.addEventListener('keydown', e => {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  const r = step && e.target.closest?.('[role=radio]'); const g = r && r.closest('[role=radiogroup]'); if (!g) return;
  const all = [...g.querySelectorAll('[role=radio]')].filter(x => !x.disabled);
  const n = all[(all.indexOf(r) + step + all.length) % all.length]; if (!n) return;
  e.preventDefault(); n.focus(); n.click();
});
start();
