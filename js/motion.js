// Motion helpers shared by the screens. Everything here does nothing when the system asks for reduced motion.
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const quiet = () => {};

/** Quiz card swap: the answered card slides away and the next one slides in (see css/motion.css, data-nav=card).
    Falls back to a plain redraw without view transitions, with reduced motion, or while a screen change is running. */
export function swapCard(update) {
  const html = document.documentElement;
  if (!document.startViewTransition || calm() || html.dataset.nav) { update(); return; }
  html.dataset.nav = 'card';
  const vt = document.startViewTransition(update);
  vt.ready.catch(quiet);
  vt.finished.catch(quiet).then(() => { if (html.dataset.nav === 'card') delete html.dataset.nav; });
}

/** Gears finished since you last opened this skill: remembers the gear you saw, and says what changed. */
export function sinceLastVisit(id, gear) {
  const k = `shift.seen.${id}`; let seen = gear;
  try { const v = localStorage.getItem(k); if (v !== null) seen = Number(v) || 0; localStorage.setItem(k, String(gear)); } catch { }
  return Math.min(seen, gear);
}
