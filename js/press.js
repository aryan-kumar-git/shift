// Press feedback on touch-down. iPhone Safari does not apply :active reliably, so presses are driven by
// Pointer Events: .is-pressed goes on at pointerdown and comes off at pointerup, pointercancel or pointerleave.
const PRESSABLE = '.key, .ans, .stop, .btn, .chip, .tile, .road-row, .seg-row button';
let held = null;
const release = () => { if (held) { held.classList.remove('is-pressed'); held = null; } };
document.addEventListener('pointerdown', e => {
  const el = e.target.closest?.(PRESSABLE);
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
  release(); held = el; el.classList.add('is-pressed');
}, { passive: true });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, release, { passive: true });
document.addEventListener('pointerleave', e => { if (e.target === held) release(); }, true);
document.addEventListener('scroll', release, { passive: true, capture: true });
// keyboard: Space and Enter press the key too
document.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.matches?.(PRESSABLE)) e.target.classList.add('is-pressed'); });
document.addEventListener('keyup', e => { if (e.target.matches?.(PRESSABLE)) e.target.classList.remove('is-pressed'); });
