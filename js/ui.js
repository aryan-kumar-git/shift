// Shared visual components: instrument cluster parts, the gear gate, icons, navigation.
import * as S from './store.js';
import { esc } from './content.js';

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const icon = {
  today: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 16.5a8 8 0 1 1 15 0"/><path d="M12 13.2 15.6 9"/><circle cx="12" cy="13.6" r="1.4"/></svg>',
  course: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c3-6 11-2 14-8"/><circle cx="5" cy="19" r="1.8"/><circle cx="19" cy="7" r="2.6"/><path d="M19 3.5v1"/></svg>',
  notes: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.8h9l3 3V20.2H6z"/><path d="M9 11h6M9 14.5h6M9 7.8h3"/></svg>',
  garage: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.2a3.6 3.6 0 0 0 4.4 4.6l-7.7 7.7a1.9 1.9 0 0 1-2.7-2.7l7.7-7.7a3.6 3.6 0 0 1-1.7-1.9z"/><path d="M15.6 5.1 17.8 3"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>',
  fuel: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V20M3.5 20h12M14 9h2.2a1.3 1.3 0 0 1 1.3 1.3v6a1.25 1.25 0 0 0 2.5 0V8.5L17.5 6"/><path d="M7.5 7.5h4"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 21V4M5.5 4.5h12l-2.5 4 2.5 4h-12"/></svg>',
  piston: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3.5" width="10" height="7" rx="1.5"/><path d="M7 6.5h10M12 10.5v4"/><circle cx="12" cy="17" r="2.6"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 19.5 1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5z"/><path d="M14 7l3 3"/></svg>'
};

export function nav(active) {
  const items = [['today', '#/', 'Today'], ['course', '#/course', 'Course'], ['notes', '#/notes', 'Notes'], ['garage', '#/garage', 'Garage']];
  return `<nav class="tabs" aria-label="Main"><span class="tabs-mark">SHIFT</span>${items.map(([k, href, label]) =>
    `<a href="${href}" class="tab${k === active ? ' on' : ''}"${k === active ? ' aria-current="page"' : ''}>${icon[k]}<span>${label}</span></a>`).join('')}</nav>`;
}

/** Mechanical odometer: five wheels, leading zeros dimmed. */
export function odometer(n) {
  const s = String(Math.min(n, 99999)); const digits = s.padStart(5, '0').split('');
  return `<span class="odo" role="img" aria-label="${plural(n, 'day')} in a row">${digits.map((d, i) =>
    `<span class="wheel${i < 5 - s.length ? ' dim' : ''}" style="--i:${i}"><span>${d}</span></span>`).join('')}</span>`;
}

/** Fuel gauge: a 180° dial from E to F with a needle at today's fuel. */
export function fuelGauge(today) {
  const pct = Math.min(1, today / S.FUEL.dailyCap);
  const R = 64, cx = 80, cy = 78;
  const pt = (a, r = R) => [cx + r * Math.cos(Math.PI * (1 - a)), cy - r * Math.sin(Math.PI * (1 - a))];
  const arc = a => { const [x, y] = pt(a); return `M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`; };
  const ticks = [0, .25, .5, .75, 1].map(a => { const [x1, y1] = pt(a, R - 13), [x2, y2] = pt(a, R - 5); return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`; }).join('');
  const [nx, ny] = pt(pct, R - 16);
  return `<svg class="gauge" viewBox="0 0 160 96" role="img" aria-label="Fuel today: ${today} of ${S.FUEL.dailyCap}" style="--to-e:${(-pct * 180).toFixed(1)}deg;--to-f:${((1 - pct) * 180).toFixed(1)}deg">
    <path d="${arc(1)}" class="g-track"/>${pct > 0.005 ? `<path d="${arc(pct)}" class="g-fill" pathLength="1"/>` : ''}
    <g class="g-ticks">${ticks}</g><text x="${cx - R + 2}" y="${cy + 16}" class="g-lab">E</text><text x="${cx + R - 8}" y="${cy + 16}" class="g-lab">F</text>
    <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="g-needle"/><circle cx="${cx}" cy="${cy}" r="6" class="g-hub"/>
  </svg>`;
}

/** Monday-to-Sunday strip: filled = active day, ring = today. */
export function weekStrip(active, now = Date.now()) {
  const d = new Date(now); const dow = (d.getDay() + 6) % 7;
  return `<ol class="week" aria-label="This week">${'MTWTFSS'.split('').map((l, i) => {
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow + i); const k = S.dayKey(day.getTime());
    const cls = active.has(k) ? 'on' : i === dow ? 'today' : i > dow ? 'future' : '';
    return `<li class="${cls}" aria-label="${day.toLocaleDateString('en-IN', { weekday: 'long' })}${active.has(k) ? ', done' : ''}"><i></i><span>${l}</span></li>`; }).join('')}</ol>`;
}

export const tyres = n => `<span class="tyres" title="Spare tyres cover a missed day" aria-label="${plural(n, 'spare tyre')}">${[0, 1].map(i =>
  `<svg viewBox="0 0 20 20" class="${i < n ? 'on' : ''}"><circle cx="10" cy="10" r="7.5"/><circle cx="10" cy="10" r="3"/></svg>`).join('')}</span>`;

/** H-pattern gear gate (1 3 5 on top, 2 4 below). Finished gears fill in the track colour; the knob sits in the current gear.
    With `from`, the knob starts in that gear (or neutral) and travels the gate into this one: the gear-up moment. */
export function shifter(gear, color, size = 'sm', service = false, from = null) {
  const X = { 1: 22, 2: 22, 3: 50, 4: 50, 5: 78 }, Y = { 1: 16, 3: 16, 5: 16, 2: 64, 4: 64 };
  const kx = gear ? X[gear] : 50, ky = gear ? Y[gear] : 40; const lg = size === 'lg';
  const shift = from !== null && from < gear && gear > 0;
  const slots = [1, 2, 3, 4, 5].map(g => `<circle cx="${X[g]}" cy="${Y[g]}" r="${g <= gear ? 6 : 4}" class="${g <= gear ? 'slot on' : 'slot'}${shift && g === gear ? ' fresh' : ''}"${g <= gear ? ` style="fill:var(--tcx, ${color})"` : ''}/>` +
    (lg ? `<text x="${X[g]}" y="${Y[g] < 40 ? Y[g] - 11 : Y[g] + 19}" text-anchor="middle" class="gate-num">${g}</text>` : '')).join('');
  const fx = from ? X[from] : 50, fy = from ? Y[from] : 40;
  const move = shift ? ` class="knob-g shifting" style="--dx:${fx - kx}px;--dy:${fy - ky}px;--my:${40 - ky}px"` : ' class="knob-g"';
  const sparks = shift ? `<g class="sparks" style="--ox:${kx}px;--oy:${ky}px" aria-hidden="true">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => {
    const r = Math.PI * a / 180, c = Math.cos(r), s2 = Math.sin(r);
    return `<line x1="${(kx + 15 * c).toFixed(1)}" y1="${(ky + 15 * s2).toFixed(1)}" x2="${(kx + 21 * c).toFixed(1)}" y2="${(ky + 21 * s2).toFixed(1)}"/>`; }).join('')}</g>` : '';
  return `<svg class="gate gate-${size}" viewBox="0 ${lg ? -10 : 2} 100 ${lg ? 100 : 76}" role="img" aria-label="Gear ${gear} of 5${service ? ', needs a service' : ''}">
    <path d="M22 16V64M50 16V64M78 16V40M22 40H78" class="gate-path"/>${slots}${sparks}
    <g${move}><circle cx="${kx}" cy="${ky}" r="${lg ? 11 : 9.5}" class="knob"/><circle cx="${kx}" cy="${ky}" r="${lg ? 3.6 : 3}" class="knob-dot${service ? ' service' : ''}"/></g>
  </svg>`;
}

export const trackDot = t => `<span class="tdot" style="--tc:${t.color}">${esc(t.title)}</span>`;

/** Skill drawings. They are inlined (not <img>) so the page's track colours and theme reach inside them.
    art() leaves a placeholder; fillArt() swaps in the drawing once fetched, from the offline cache when there is one. */
const ART_PATH = { sql: 'skills/sql', stats: 'skills/stats', bay: 'skills/bay', dial: 'mascot/dial' };
export const ART = new Set(Object.keys(ART_PATH));
const artCache = new Map(); let artN = 0;
export const art = (id, size = '') => ART.has(id) ? `<span class="art" data-art="${id}" data-size="${size}" aria-hidden="true"></span>` : '';
export async function fillArt(root = document) {
  for (const el of root.querySelectorAll('.art[data-art]:empty')) {
    const id = el.dataset.art;
    try {
      if (!artCache.has(id)) artCache.set(id, fetch(`art/${ART_PATH[id]}.svg`).then(r => r.ok ? r.text() : ''));
      const svg = await artCache.get(id); if (!svg) continue;
      el.innerHTML = svg.replace('<svg ', `<svg class="ill ${el.dataset.size}" `).replace(/id="([^"]+)"/g, (_, x) => `id="${x}-${el.dataset.size || 'm'}-${++artN}"`);
    } catch { /* a missing drawing never blocks the screen */ }
  }
}

/** Dial, the mascot. On Today and finish screens, and small in the answer bar once you have answered (never in the
    question itself). The needle shows the result: low under 50%, upright for 50 to 79%, high at 80% and up; on Today
    it rests a little right of upright. In the answer bar: high for right, upright for "have another go", low for wrong. */
export const dial = (mood = 'today', size = '') => `<span class="dial" data-mood="${mood}">${art('dial', size)}</span>`;
