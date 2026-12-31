import { emblem } from '../js/emblems.js';
import { ICON } from '../js/icons.js';
import '../js/press.js';

const TRACKS = [
  ['data', 'Data', 'Maths, statistics, SQL, Python, Excel, BI'],
  ['ba', 'Business analysis', 'Requirements, UAT, process, cases, delivery'],
  ['ai', 'AI', 'LLMs, prompts, RAG, evaluation, governance'],
  ['think', 'Thinking', 'Problem solving, guesstimates, interviews'],
  ['side', 'Side skills', 'Finance, UX, negotiation, speaking'],
  ['engine', 'Engine bay', 'How vehicles work'],
];
const HEROES = [['sql', 'data', 'SQL: joined pipes'], ['stats', 'data', 'Statistics: a balance scale'], ['bay', 'engine', 'How vehicles work: piston and crank']];
const MASCOTS = [['dial-sketch', 'Dial', 'A dial-face bot. The needle shows its mood.'], ['spanner', 'Torque', 'A spanner whose open jaw is its head.'], ['drip', 'Drip', 'An oil can with one drop ready on the spout.']];

const text = u => fetch(u).then(r => r.text());
const art = await Promise.all([...HEROES.map(([n]) => text(`../art/skills/${n}.svg`)), ...MASCOTS.map(([n]) => text(`mascots/${n}.svg`))]);
const sized = (src, cls) => src.replace('<svg ', `<svg class="ill ${cls}" `);
// ids must stay unique on the page, and each drawing appears many times
let uid = 0;
const unique = s => { const n = ++uid; return s.replace(/id="([^"]+)"/g, (_, id) => `id="${id}-${n}"`); };

const gauge = f => {
  const a = Math.PI * (1 - f), x = 66 + 50 * Math.cos(a), y = 70 - 50 * Math.sin(a);
  const nx = 66 + 40 * Math.cos(a), ny = 70 - 40 * Math.sin(a);
  return `<svg class="k-gauge" viewBox="0 0 132 92" aria-hidden="true" focusable="false">
    <path class="g-track" d="M16 70A50 50 0 0 1 116 70"/>
    <path class="g-fill" d="M16 70A50 50 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}"/>
    <path class="g-tick" d="M66 14v8M24 70h-6M114 70h-6"/>
    <path class="g-needle" d="M66 70L${nx.toFixed(1)} ${ny.toFixed(1)}"/><circle class="g-hub" cx="66" cy="70" r="5"/>
    <text x="10" y="88">E</text><text x="116" y="88">F</text></svg>`;
};
const odo = n => String(n).padStart(6, '0').split('').map((d, i, a) => `<span class="${a.slice(0, i + 1).every(c => c === '0') ? 'dim' : ''}">${d}</span>`).join('');

function paneHTML(theme) {
  const sw = (name, v) => `<div class="sw"><i style="background:${v}"></i>${name}<br>${v}</div>`;
  const base = theme === 'light'
    ? [['Paper', '#EEEEEE'], ['Panel', '#FFFFFF'], ['Ink', '#222831'], ['Action blue', '#304B8E'], ['Correct', '#1E7A4C'], ['Incorrect', '#B3261E'], ['Fuel only', '#FFD369']]
    : [['Paper', '#222831'], ['Panel', '#2B3139'], ['Ink', '#EEEEEE'], ['Action blue', '#83D7EA'], ['Correct', '#5BC48C'], ['Incorrect', '#F2867D'], ['Fuel only', '#FFD369']];
  return `
  <h2 class="k-h2">${theme === 'light' ? 'Light' : 'Dark'}</h2>
  <p class="k-small">Base colours. Action blue drives every next step. Correct and incorrect never borrow a track colour.</p>
  <div class="row">${base.map(([n, v]) => sw(n, v)).join('')}</div>

  <h2 class="k-h2">Track worlds</h2>
  <p class="k-small">Each track fills large areas with its tint, puts white text only on its shade, and uses its accent for fills and drawings. The emblem lights one segment per finished gear.</p>
  ${TRACKS.map(([id, name, sub]) => `
    <div class="world" data-track="${id}">
      <div class="world-top"><div><h3 class="k-h3">${name}</h3><p class="k-small">${sub}</p></div></div>
      <div class="world-body">${[0, 1, 2, 3, 4, 5].map(g => `<figure>${emblem(id, g)}<figcaption>${g ? 'Gear ' + g : 'New'}</figcaption></figure>`).join('')}
        <button class="key track" type="button">Open ${id === 'ai' ? name : name.toLowerCase()}</button></div>
    </div>`).join('')}

  <h2 class="k-h2">Type</h2>
  <div class="typeset">
    <p class="k-display">Gear 2: joins</p>
    <p class="k-h1">Today</p>
    <p class="k-h2">Five questions on joins</p>
    <p class="k-h3">Which rows survive a left join?</p>
    <p class="k-body">Barlow for reading, Barlow Condensed 600 for headings, keys and numbers. Figures are tabular so scores and timers don't jitter.</p>
    <p class="k-small">Small text: notes, sources, timings.</p>
  </div>

  <h2 class="k-h2">Keys</h2>
  <p class="k-small">Every button is an enamel key with a 4&nbsp;px edge. On touch it travels 3&nbsp;px in 80&nbsp;ms and springs back in 140&nbsp;ms.</p>
  <div class="row">
    <button class="key primary" type="button">Start lesson</button>
    <button class="key" type="button">${ICON.book}Pit notes</button>
    <button class="key primary is-pressed" type="button">Pressed</button>
    <button class="key primary" type="button" disabled>Check</button>
  </div>

  <h2 class="k-h2">Answer keys</h2>
  <p class="k-small">Chosen, wrong, right and set aside. A wrong pick says "Not this one" and stays pressed in, so the learner sees what they tried.</p>
  <div class="stack" role="radiogroup" aria-label="Answer key states">
    <button class="ans" type="button" role="radio" aria-checked="false"><span class="badge">A</span>INNER JOIN keeps every order</button>
    <button class="ans" type="button" role="radio" aria-checked="true"><span class="badge">B</span>LEFT JOIN keeps every order</button>
    <button class="ans is-wrong" type="button" role="radio" aria-checked="false" aria-disabled="true"><span class="badge">${ICON.cross}</span>RIGHT JOIN keeps every order<span class="why">Not this one</span></button>
    <button class="ans is-right" type="button" role="radio" aria-checked="false"><span class="badge">${ICON.check}</span>LEFT JOIN keeps every order</button>
    <button class="ans is-dim" type="button" role="radio" aria-checked="false" aria-disabled="true"><span class="badge">D</span>A CROSS JOIN keeps every order</button>
  </div>

  <h2 class="k-h2">Bottom bar and verdict</h2>
  <p class="k-small">One next action. After Check the bar itself turns into the verdict, in the same place, with the explanation and Continue.</p>
  <div class="demo-bar"><div class="k-bar"><button class="key primary wide" type="button">Check</button></div></div>
  <div class="demo-bar"><div class="k-bar is-ok"><div class="verdict"><span class="v-ico">${ICON.check}</span><p class="v-title">Right</p>
    <p class="v-text">A left join keeps every row from the left table, here orders, and fills the missing customer columns with NULL.</p></div>
    <button class="key ok wide" type="button">Continue</button></div></div>
  <div class="demo-bar"><div class="k-bar is-bad"><div class="verdict"><span class="v-ico">${ICON.cross}</span><p class="v-title">Not quite</p>
    <p class="v-text">A right join keeps the customers instead. Look at which table sits on the left of the join.</p></div>
    <button class="key bad wide" type="button">Try again</button></div></div>

  <h2 class="k-h2">Sheet</h2>
  <div class="sheet-host"><div class="k-sheet" role="dialog" aria-label="Pit note"><span class="grab"></span>
    <h3 class="k-h3">Pit note: left join</h3><p class="k-body">Every row on the left stays. Rows on the right join only where the key matches; the rest come back as NULL.</p>
    <button class="key primary wide" type="button">Back to the question</button></div></div>

  <h2 class="k-h2">Quiz progress</h2>
  <p class="k-small">Always action blue, whatever the track. The ring marks the current question.</p>
  <div class="prog" role="img" aria-label="Question 4 of 8"><i class="on"></i><i class="on"></i><i class="on"></i><i class="now"></i><i></i><i></i><i></i><i></i></div>

  <h2 class="k-h2">Course road</h2>
  <p class="k-small">A road with a dashed centre line. Stops sit on it like mile markers: done, current, gear test, locked, and the capstone plate.</p>
  <div class="road" data-track="data">
    ${[['done', ICON.check, 'Gear 1: averages and spread', 'Done'], ['done', ICON.check, 'Gear 2: joins', 'Done'], ['now', '<span class="k-num" style="font-size:26px">3</span>', 'Gear 3: grouping', 'Lesson 2 of 4'],
       ['test', ICON.flag, 'Gear test', 'Pass at 80% to skip ahead'], ['locked', ICON.lock, 'Gear 4: window functions', 'After gear 3'], ['cap', 'SQL 5', 'Capstone', 'A query pack for your portfolio']]
      .map(([k, ic, t, s]) => `<div class="road-row"><button class="stop ${k}" type="button" ${k === 'locked' ? 'aria-disabled="true"' : ''} aria-label="${t}">${ic}</button><div><p class="stop-label">${t}</p><p class="k-small">${s}</p></div></div>`).join('')}
  </div>

  <h2 class="k-h2">Gauge and odometer</h2>
  <p class="k-small">The one place yellow appears. The gauge shows today's fuel against the daily cap; the odometer shows the total.</p>
  <div class="gauge-row">${gauge(0.7)}<p><strong>140 of 200</strong>fuel today</p><div class="k-odo" aria-label="2,480 total fuel">${odo(2480)}</div></div>

  <h2 class="k-h2">Illustrations at 48, 96 and 240</h2>
  <p class="k-small">One shared system: a rounded plate, the track accent, its shade, a white highlight and an ink line. Bolts, ring lines and highlights drop out at 48.</p>
  <div class="heroes">${HEROES.map(([n, t, cap], i) => `<figure class="hero-row" data-track="${t}">
      ${['s48', '', 's240'].map(c => unique(sized(art[i], c))).join('')}<figcaption>${cap}</figcaption></figure>`).join('')}</div>
  <h3 class="k-h3" style="margin-top:18px">Illustration rules</h3>
  <ul class="rules">
    <li>96 grid, 4 px margin, plate corner radius 22.</li>
    <li>Ink line 2.5 with round joins. No gradients, no outer shadows, no glow.</li>
    <li>Five roles only: plate (tint), body (accent), underside (shade), highlight (white at 55%), line (ink).</li>
    <li>Light comes from the top left: shade on the lower or right face, highlight on the upper left.</li>
    <li>Small details carry the class i-detail and disappear at 48 px.</li>
    <li>Each moving part is a named group (valve, beam, crank) so a later animation can turn it.</li>
    <li>Colours are presentation attributes that page CSS overrides, so one file serves every track and both themes.</li>
  </ul>

  <h2 class="k-h2">Mascot sketches</h2>
  <p class="k-small">Three original ideas. Pick one, or none. A mascot would appear only on Today and the finish screen, never inside a question.</p>
  <div class="mascots">${MASCOTS.map(([n, name, d], i) => `<figure data-track="${['data', 'think', 'ai'][i]}">${unique(sized(art[3 + i], ''))}${unique(sized(art[3 + i], 's48'))}<figcaption>${name}<br><span class="k-small">${d}</span></figcaption></figure>`).join('')}</div>
  `;
}

for (const pane of document.querySelectorAll('.pane')) pane.innerHTML = paneHTML(pane.dataset.theme);
// the demo keys toggle like the real ones
for (const a of document.querySelectorAll('.stack .ans:not([aria-disabled])')) a.addEventListener('click', () => {
  for (const b of a.parentElement.querySelectorAll('.ans:not(.is-right)')) if (!b.getAttribute('aria-disabled')) b.setAttribute('aria-checked', 'false');
  if (!a.classList.contains('is-right')) a.setAttribute('aria-checked', 'true');
});
document.documentElement.dataset.ready = '1';
