// Track emblems: one car part per track, drawn on a 48 grid. Each part has five segments; the segments light up
// as gears are finished (0 to 5). Colours come from the page (.emb rules in kit.css), so one function serves
// every track world in light and dark.
const P = (a, r, c = 24) => [c + r * Math.cos(a * Math.PI / 180), c + r * Math.sin(a * Math.PI / 180)].map(n => +n.toFixed(2));
const arc = (a1, a2, r) => { const [x1, y1] = P(a1, r), [x2, y2] = P(a2, r); return `M${x1} ${y1}A${r} ${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
const lit = (i, g) => (i < g ? ' on' : '');
const wrap = (track, g, body) =>
  `<svg class="emb" viewBox="0 0 48 48" aria-hidden="true" focusable="false" data-part="${track}" data-gear="${g}">${body}</svg>`;

const PARTS = {
  // dial gauge: five arcs across a 240 degree sweep, needle points at the gear reached
  data(g) {
    let s = '<circle class="e-body" cx="24" cy="24" r="20"/>';
    for (let i = 0; i < 5; i++) { const a = 150 + i * 48 + 4; s += `<path class="e-arc${lit(i, g)}" d="${arc(a, a + 40, 14.5)}"/>`; }
    const [nx, ny] = P(150 + Math.max(g, 0.15) * 48, 11);
    return s + `<path class="e-line" d="M24 24L${nx} ${ny}"/><circle class="e-ink" cx="24" cy="24" r="3"/>`;
  },
  // cog with five teeth
  ba(g) {
    let s = '';
    for (let i = 0; i < 5; i++) s += `<rect class="e-seg${lit(i, g)}" x="19.5" y="2.5" width="9" height="11" rx="2" transform="rotate(${i * 72} 24 24)"/>`;
    return s + '<circle class="e-body" cx="24" cy="24" r="14"/><circle class="e-line" cx="24" cy="24" r="5"/>';
  },
  // spark plug: terminal at the bottom, gap at the top, five rays from the gap
  ai(g) {
    let s = '';
    for (let i = 0; i < 5; i++) { const a = 200 + i * 35; const [x1, y1] = P(a, 7, 0), [x2, y2] = P(a, 13, 0);
      s += `<path class="e-arc${lit(i, g)}" stroke-width="3.5" d="M${24 + x1} ${17 + y1}L${24 + x2} ${17 + y2}"/>`; }
    return s +
      '<path class="e-line" d="M24 17v4M21 17h4v4"/>' +
      '<rect class="e-body" x="18.5" y="21" width="11" height="8" rx="1.5"/>' +
      '<path class="e-body" d="M17 29h14v5l-2 2H19l-2-2z"/>' +
      '<rect class="e-body" x="20.5" y="36" width="7" height="9" rx="2"/>';
  },
  // steering wheel: five rim arcs, three spokes
  think(g) {
    let s = '<circle class="e-body" cx="24" cy="24" r="20"/>';
    for (let i = 0; i < 5; i++) { const a = -90 + i * 72 + 5; s += `<path class="e-arc${lit(i, g)}" d="${arc(a, a + 62, 16.5)}"/>`; }
    return s + '<path class="e-line" d="M10.5 26.5L20 24.5M37.5 26.5L28 24.5M24 29v9"/><circle class="e-body" cx="24" cy="25.5" r="5"/>';
  },
  // wheel: tyre, rim, five spokes
  side(g) {
    let s = '<circle class="e-ink" cx="24" cy="24" r="21"/><circle class="e-body" cx="24" cy="24" r="15"/>';
    for (let i = 0; i < 5; i++) s += `<path class="e-seg${lit(i, g)}" d="M21.6 21L22 10.5h4l.4 10.5z" transform="rotate(${i * 72} 24 24)"/>`;
    return s + '<circle class="e-body" cx="24" cy="24" r="4.5"/>';
  },
  // finned cylinder: five cooling fins, head on top
  engine(g) {
    let s = '<rect class="e-body" x="15" y="4" width="18" height="7" rx="2"/><rect class="e-body" x="17" y="9" width="14" height="33" rx="1.5"/>';
    for (let i = 0; i < 5; i++) { const y = 37 - i * 6.2; s += `<rect class="e-seg${lit(i, g)}" x="7" y="${y.toFixed(1)}" width="34" height="4" rx="2"/>`; }
    return s + '<path class="e-line" d="M21 46h6"/>';
  },
};

export function emblem(track, gear = 0) {
  const g = Math.max(0, Math.min(5, gear | 0));
  return wrap(track, g, (PARTS[track] || PARTS.data)(g));
}
