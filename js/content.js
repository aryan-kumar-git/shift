// Loads the course map and lessons, and renders the small markdown subset lessons are written in.
let course = null;
const lessonCache = new Map();

export async function loadCourse() {
  if (course) return course;
  const r = await fetch('content/course.json', { cache: 'no-cache' });
  course = await r.json();
  course.trackIndex = Object.fromEntries(course.tracks.map(t => [t.id, t]));
  course.sectionIndex = Object.fromEntries(course.sections.map(s => [s.id, s]));
  course.lessonIndex = {};
  for (const l of course.lessons) course.lessonIndex[l.id] = l;     // summaries (title, section, gear, cards)
  return course;
}

export async function loadLesson(id) {
  if (lessonCache.has(id)) return lessonCache.get(id);
  const r = await fetch(`content/lessons/${id}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`Lesson ${id} is missing`);
  const l = await r.json(); lessonCache.set(id, l); return l;
}

/** Next lesson on the main path that isn't finished yet (Engine Bay and side quests are bonuses). */
export function nextLesson(c, st) {
  return c.path.map(id => c.lessonIndex[id]).find(l => l && !st.lessonsDone.has(l.id)) || null;
}
export function nextBonus(c, st) {
  return c.bonus.map(id => c.lessonIndex[id]).find(l => l && !st.lessonsDone.has(l.id)) || null;
}

// ---------- markdown subset ----------
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
}
export function md(src = '') {
  const lines = String(src).split('\n'); const out = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) {
      const buf = []; i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue;
    }
    if (l.startsWith('|')) {
      const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim());
      const head = cells(rows[0]); const body = rows.slice(2).map(cells);
      out.push(`<div class="tbl"><table><thead><tr>${head.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(x => `<td>${inline(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^(- |\d+\. )/.test(l)) {
      const ordered = /^\d+\. /.test(l); const items = [];
      while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) items.push(lines[i++].replace(/^(- |\d+\. )/, ''));
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    if (l.startsWith('> ')) { out.push(`<p class="callout">${inline(l.slice(2))}</p>`); i++; continue; }
    if (l.startsWith('### ')) { out.push(`<h3>${inline(l.slice(4))}</h3>`); i++; continue; }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(- |\d+\. |\||> |```|### )/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('');
}
export { esc };
