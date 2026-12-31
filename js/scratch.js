// Scratchpad: rough paper for working things out during a quiz. Pencil, finger or mouse; never saved.
// Built around what Safari gives web pages from an Apple Pencil (checked 31 Dec 2026):
//  - pressure sets the line width (the USB-C Pencil reports a flat 0.5, which still draws a normal line)
//  - tilt: lay the Pencil low and it shades, wider and lighter, like the side of a lead
//  - hover (M2 and later iPads): a ring shows where the ink or the eraser will land
//  - predicted points draw a little ahead of the tip, so ink keeps up with the Pencil
//  - double-tap, squeeze, barrel roll and haptics are native-app only, so tools are on screen, and a two-finger tap undoes
// Palm rejection is not guaranteed for web pages, so once a Pencil has touched the pad, fingers and palms no longer draw.
import { calm } from './motion.js';

const SVG = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const PEN = SVG('<path d="m4.5 19.5 1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5z"/><path d="M14 7l3 3"/>');
const ERASER = SVG('<path d="m9.5 19.5-5-5a1.8 1.8 0 0 1 0-2.5l8-8a1.8 1.8 0 0 1 2.5 0l5 5a1.8 1.8 0 0 1 0 2.5l-7.5 8z"/><path d="M9.5 19.5h10M8 8.5l7.5 7.5"/>');
const UNDO = SVG('<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H12"/>');

/** Adds the scratchpad to a quiz screen. `button` opens it; `foot` is the answer bar it sits above (or beside, in wide landscape). */
export function mountScratch(root, button, foot) {
  const sheet = document.createElement('section');
  sheet.className = 'scratch'; sheet.hidden = true; sheet.setAttribute('aria-label', 'Scratchpad');
  sheet.innerHTML = `<div class="sc-bar"><p class="sc-title" tabindex="-1">Scratchpad<span class="sc-sub">Rough work. It isn’t saved.</span></p>
    <div class="sc-tools"><button type="button" class="sc-tool" data-tool="pen" aria-pressed="true" aria-label="Pen">${PEN}</button>
      <button type="button" class="sc-tool" data-tool="eraser" aria-pressed="false" aria-label="Eraser">${ERASER}</button>
      <button type="button" class="sc-tool" data-act="undo" aria-label="Undo">${UNDO}</button>
      <button type="button" class="sc-text" data-act="clear">Clear</button><button type="button" class="sc-text" data-act="close">Close</button></div></div>
    <div class="sc-paper"><canvas class="sc-canvas" aria-hidden="true"></canvas><canvas class="sc-live" aria-hidden="true"></canvas><span class="sc-hover" hidden></span></div>`;
  root.append(sheet);
  const paper = sheet.querySelector('.sc-paper'), canvas = sheet.querySelector('.sc-canvas'), live = sheet.querySelector('.sc-live');
  const hover = sheet.querySelector('.sc-hover'), sub = sheet.querySelector('.sc-sub');
  const ctx = canvas.getContext('2d'), lctx = live.getContext('2d');
  let tool = 'pen', penSeen = false, stroke = null, strokes = [], dpr = 1;
  const touches = new Map(); let twoFinger = null;   // for the two-finger undo tap

  const ink = () => getComputedStyle(root).getPropertyValue('--ink').trim() || '#222831';
  // a point is [x, y, pressure, flat]; flat runs 0 (upright) to 1 (laid low), only from a Pencil
  const width = (t, p, f) => t === 'eraser' ? 24 : (1.1 + p * 3.2) * (1 + f * 3);
  const alpha = (t, f) => t === 'eraser' ? 1 : 1 - f * 0.55;
  const style = (c, s, a, b) => {
    c.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
    c.strokeStyle = c.fillStyle = ink(); c.globalAlpha = alpha(s.tool, (a[3] + b[3]) / 2); c.lineWidth = width(s.tool, (a[2] + b[2]) / 2, (a[3] + b[3]) / 2);
    c.lineCap = 'round'; c.lineJoin = 'round';
  };
  const segment = (c, s, a, b) => { style(c, s, a, b); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke(); };
  const dot = (c, s, a) => { if (s.tool === 'eraser') return; style(c, s, a, a); c.beginPath(); c.arc(a[0], a[1], c.lineWidth / 2, 0, Math.PI * 2); c.fill(); };
  const wipe = c => { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, c.canvas.width, c.canvas.height); c.setTransform(dpr, 0, 0, dpr, 0, 0); };
  const redraw = () => {
    wipe(ctx); wipe(lctx);
    for (const s of strokes) { if (s.pts.length === 1) dot(ctx, s, s.pts[0]); for (let i = 1; i < s.pts.length; i++) segment(ctx, s, s.pts[i - 1], s.pts[i]); }
    ctx.globalAlpha = 1;
  };
  const fit = () => {
    if (sheet.hidden) return;
    const r = paper.getBoundingClientRect(); dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    for (const c of [canvas, live]) if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    redraw();
  };
  const flatOf = e => {
    if (e.pointerType !== 'pen') return 0;
    let alt = e.altitudeAngle;                               // π/2 = upright
    if (alt === undefined && (e.tiltX || e.tiltY)) alt = Math.PI / 2 - Math.min(Math.PI / 2, Math.hypot(e.tiltX, e.tiltY) * Math.PI / 180);
    if (alt === undefined) return 0;
    return Math.max(0, Math.min(1, (0.95 - alt) / 0.6));      // starts shading below about 54°
  };
  const at = e => { const r = paper.getBoundingClientRect(); const p = e.pointerType === 'mouse' || !e.pressure ? 0.5 : e.pressure; return [e.clientX - r.left, e.clientY - r.top, p, flatOf(e)]; };

  const showHover = e => {
    const [x, y] = at(e); const d = Math.max(8, width(tool, 0.5, 0));
    hover.hidden = false; hover.dataset.tool = tool;
    hover.style.cssText = `width:${d}px;height:${d}px;transform:translate(${x - d / 2}px,${y - d / 2}px)`;
  };
  const pencilMode = () => { if (penSeen) return; penSeen = true; sub.textContent = 'Pencil mode: rest your hand on the screen. Two-finger tap to undo.'; };

  paper.addEventListener('pointerdown', e => {
    if (e.pointerType === 'pen') pencilMode();
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) twoFinger = { t: performance.now(), ok: true };
      if (penSeen) return;                                   // palm rejection: fingers don't draw once the Pencil is in use
    }
    if (e.button > 0 || stroke) return;
    e.preventDefault(); paper.setPointerCapture?.(e.pointerId); hover.hidden = true;
    stroke = { tool, id: e.pointerId, pts: [at(e)] }; strokes.push(stroke); dot(ctx, stroke, stroke.pts[0]);
  });
  paper.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch' && touches.has(e.pointerId) && twoFinger) {
      const s = touches.get(e.pointerId); if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) twoFinger.ok = false;
    }
    if (e.pointerType === 'pen' && !e.buttons && !stroke) { showHover(e); return; }   // Pencil hovering above the screen
    if (!stroke || e.pointerId !== stroke.id) return;
    const evs = e.getCoalescedEvents?.() || []; for (const ev of evs.length ? evs : [e]) {
      const p = at(ev); segment(ctx, stroke, stroke.pts[stroke.pts.length - 1], p); stroke.pts.push(p);
    }
    // predicted points: drawn on a separate layer and replaced on every move, so the line keeps up with the tip
    wipe(lctx); const pred = e.getPredictedEvents?.() || [];
    let last = stroke.pts[stroke.pts.length - 1]; for (const ev of pred) { const p = at(ev); segment(lctx, stroke, last, p); last = p; }
    ctx.globalAlpha = 1;
  });
  const end = e => {
    if (e.pointerType === 'touch') {
      touches.delete(e.pointerId);
      if (twoFinger && touches.size === 0) { if (twoFinger.ok && performance.now() - twoFinger.t < 300) undo(); twoFinger = null; }
    }
    if (stroke && e.pointerId === stroke.id) { stroke = null; wipe(lctx); }
  };
  paper.addEventListener('pointerup', end); paper.addEventListener('pointercancel', end);
  paper.addEventListener('pointerleave', e => { if (e.pointerType === 'pen' && !stroke) hover.hidden = true; });

  function undo() { if (stroke) return; strokes.pop(); redraw(); }
  const setTool = t => { tool = t; sheet.querySelectorAll('.sc-tool[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === t))); hover.hidden = true; };
  sheet.querySelectorAll('.sc-tool[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  sheet.querySelector('[data-act=undo]').onclick = undo;
  sheet.querySelector('[data-act=clear]').onclick = () => { strokes = []; redraw(); };
  sheet.querySelector('[data-act=close]').onclick = () => close(true);

  // Wide landscape (an iPad on its side, a laptop): the pad stands beside the question, full height.
  // Otherwise it sits just above the answer bar, which changes height when the verdict appears,
  // and the question gets room underneath, so any answer can be scrolled up above the pad.
  const SIDE = window.matchMedia('(orientation: landscape) and (min-width: 1000px) and (min-height: 600px)');
  const place = () => {
    const side = SIDE.matches; root.classList.toggle('pad-side', side); sheet.classList.toggle('side', side);
    if (side) { sheet.style.bottom = ''; root.style.removeProperty('--pad-h'); }
    else { sheet.style.bottom = `${foot.offsetHeight}px`; sheet.style.setProperty('--foot-h', `${foot.offsetHeight}px`); root.style.setProperty('--pad-h', `${sheet.offsetHeight}px`); }
    fit();
  };
  // one placement per frame: moving the pad can resize the answer bar, which must not set off another move in the same frame
  let queued = 0; const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; if (!sheet.hidden) place(); }); };
  const ro = window.ResizeObserver ? new ResizeObserver(later) : null;
  const onKey = e => {
    if (e.key === 'Escape') close(true);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  };

  function open() {
    sheet.hidden = false; root.classList.add('pad-open'); button.setAttribute('aria-expanded', 'true'); ro?.observe(foot); place();
    window.addEventListener('resize', later); SIDE.addEventListener?.('change', later); document.addEventListener('keydown', onKey);
    requestAnimationFrame(() => sheet.classList.add('open'));
    sheet.querySelector('.sc-title').focus({ preventScroll: true });
  }
  function close(refocus) {
    if (sheet.hidden) return;
    sheet.classList.remove('open'); root.classList.remove('pad-open', 'pad-side'); button.setAttribute('aria-expanded', 'false'); ro?.disconnect();
    window.removeEventListener('resize', later); SIDE.removeEventListener?.('change', later); document.removeEventListener('keydown', onKey);
    const hide = () => { if (!sheet.classList.contains('open')) sheet.hidden = true; };
    if (calm()) hide(); else setTimeout(hide, 200);
    if (refocus) button.focus({ preventScroll: true });
  }
  button.setAttribute('aria-expanded', 'false');
  button.onclick = () => (sheet.hidden ? open() : close(true));
  setTool('pen');
  // a new question gets a clean sheet; the pad stays open if you had it open
  return { reset: () => { strokes = []; stroke = null; redraw(); }, close: () => close(false) };
}
