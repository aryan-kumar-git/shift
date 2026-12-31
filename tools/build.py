#!/usr/bin/env python3
"""Build SHIFT: validate every lesson, compile content/course.json, make note-sheet PDFs, write sw.js.
    python3 tools/build.py            # everything
    python3 tools/build.py --no-pdf   # skip note sheets (faster while editing)
Fails loudly if any answer can't be checked (bad option index, SQL that errors or returns nothing, sheet formulas that don't give
their answer, a measure that errors or gives only blanks, unknown ids). Sheet steps run through tools/sheetcheck.mjs and measure
solutions through tools/check_measures.mjs, both in Node.js (on PATH, or the copy inside Playwright for Python)."""
import json, sqlite3, sys, hashlib, html, os, pathlib, re, shutil, subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
C = ROOT / 'content'
errors = []
def err(msg): errors.append(msg)
sheet_steps = []   # checked together at the end by check_sheets()
measures = []  # measure steps, run together once every lesson has been read

def node_binary():
    """Node.js from PATH, or the copy that ships inside Playwright for Python."""
    found = shutil.which('node')
    if found: return found
    try:
        import playwright
        bundled = pathlib.Path(playwright.__file__).parent / 'driver' / ('node.exe' if os.name == 'nt' else 'node')
        return str(bundled) if bundled.is_file() else None
    except ImportError:
        return None

def check_measures(items):
    """Run every measure solution with js/dax.js (tools/check_measures.mjs), so a typo fails the build."""
    node = node_binary()
    if not node:
        return err('measure steps need Node.js to check their solutions: install Node.js, or Playwright for Python (it includes Node), then build again')
    try:
        r = subprocess.run([node, str(ROOT / 'tools' / 'check_measures.mjs')], input=json.dumps(items), capture_output=True, text=True, encoding='utf-8', timeout=300)
    except subprocess.TimeoutExpired:
        return err('measure check did not finish within 5 minutes')
    try:
        results = json.loads(r.stdout)
    except ValueError:
        return err(f'measure check could not run: {(r.stderr or r.stdout).strip()[-600:]}')
    for x in results:
        if x.get('error'): err(f'{x["where"]}: measure solution fails: {x["error"]}')
        elif x.get('blank'): err(f'{x["where"]}: measure solution gives only blanks (no rows and no total)')

base = json.loads((C / 'src' / 'course_base.json').read_text())
db = sqlite3.connect(C / 'db' / 'pitstop.db')
sections = {s['id']: s for s in base['sections']}
tracks = {t['id']: t for t in base['tracks']}

def check_step(s, where):
    t = s.get('type')
    if t == 'mcq':
        if not (0 <= s['answer'] < len(s['options'])): err(f'{where}: mcq answer out of range')
    elif t == 'number':
        if not isinstance(s['answer'], (int, float)): err(f'{where}: number answer missing')
    elif t == 'order':
        if len(s['items']) < 2: err(f'{where}: order needs 2+ items')
    elif t == 'buckets':
        for it in s['items']:
            if it['bucket'] not in s['buckets']: err(f'{where}: bucket "{it["bucket"]}" not in {s["buckets"]}')
    elif t == 'sql':
        try:
            rows = db.execute(s['solution']).fetchall()
            if not rows: err(f'{where}: SQL solution returns no rows')
            if s.get('starter', '').strip() == s['solution'].strip(): pass  # a pre-typed first query is intended
        except Exception as e:
            err(f'{where}: SQL solution fails: {e}')
    elif t == 'python':   # fields only: the build never runs Pyodide
        for k in ('prompt', 'check'):
            if not isinstance(s.get(k), str) or not s[k].strip(): err(f'{where}: python step needs a non-empty "{k}"')
        for k in ('starter', 'explain'):
            if k in s and not isinstance(s[k], str): err(f'{where}: python "{k}" must be text')
    elif t == 'sheet':
        for k in ('prompt', 'grid', 'target', 'solution', 'answer'):
            if k not in s: err(f'{where}: sheet step needs {k}')
        if not re.fullmatch(r'[A-Z]{1,3}[0-9]+', str(s.get('target', ''))): err(f'{where}: sheet target must be a cell such as D2')
        if not str(s.get('solution', '')).startswith('='): err(f'{where}: sheet solution must start with =')
        if not isinstance(s.get('grid'), list) or not all(isinstance(r, list) for r in s.get('grid', [])): err(f'{where}: sheet grid must be a list of rows')
        if 'mustUse' in s and not all(isinstance(x, str) for x in s['mustUse']): err(f'{where}: sheet mustUse must be function names')
        a = s.get('answer')
        if 'answer' in s and (a is None or not isinstance(a, (int, float, str, bool))): err(f'{where}: sheet answer must be a number, text, true/false or an error code such as #N/A')
        if 'looseText' in s and (not isinstance(s['looseText'], bool) or not isinstance(a, str)): err(f'{where}: sheet looseText must be true or false, on a step with a text answer')
        if 'tolerance' in s and (isinstance(s['tolerance'], bool) or not isinstance(s['tolerance'], (int, float)) or s['tolerance'] < 0): err(f'{where}: sheet tolerance must be a number of 0 or more')
        if isinstance(s.get('grid'), list) and not all(v is None or isinstance(v, (int, float, str, bool)) for r in s['grid'] if isinstance(r, list) for v in r): err(f'{where}: sheet grid cells must be numbers, text, true/false or null')
        if not [e for e in errors if e.startswith(f'{where}: ')]: sheet_steps.append({'where': where, 'step': s})
    elif t == 'measure':
        before = len(errors)
        for k in ('prompt', 'groupBy', 'solution'):
            if not s.get(k): err(f'{where}: measure step needs {k}')
        if not re.match(r"^\s*(\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_ ]*?)\s*:?=(?!=)", s.get('solution', '')): err(f'{where}: measure solution must start with "Name ="')
        gb = s.get('groupBy') or []
        if not isinstance(gb, list) or not 1 <= len(gb) <= 2: err(f'{where}: measure groupBy must list one or two table[column]')
        for g in gb if isinstance(gb, list) else []:
            m = re.match(r"^'?([^'\[]+)'?\[([^\]]+)\]$", str(g).strip())
            cols = [r[1].lower() for r in db.execute(f'PRAGMA table_info("{m[1]}")')] if m else []
            if not m or m[2].lower() not in cols: err(f'{where}: measure groupBy {g} is not a table[column] in pitstop.db')
        if len(errors) == before: measures.append({'where': where, 'solution': s['solution'], 'groupBy': gb})   # well formed, so run it
    elif t == 'slider':
        if not (s['min'] < s['answer'] < s['max']): err(f'{where}: slider answer outside range')
    elif t == 'speak':
        if not s.get('rubric'): err(f'{where}: speak needs a rubric')
    elif t not in ('read', 'reveal', 'ideas'):
        err(f'{where}: unknown step type {t}')

lessons, card_ids = [], set()
for f in sorted((C / 'lessons').glob('*.json')):
    L = json.loads(f.read_text())
    if L['id'] != f.stem: err(f'{f.name}: id mismatch')
    if L['section'] not in sections: err(f'{f.name}: unknown section {L["section"]}')
    for k in ('title', 'resume', 'cues', 'steps', 'cards', 'minutes'):
        if k not in L: err(f'{f.name}: missing {k}')
    for i, s in enumerate(L['steps']): check_step(s, f'{L["id"]} step {i + 1}')
    for x in (L.get('study') or {}).get('sources', []):
        if not str(x.get('url', '')).startswith('https://') or not x.get('title') or not x.get('by'): err(f'{L["id"]}: study sources need title, by and an https url')
    for q in L['cards']:
        if q['id'] in card_ids: err(f'duplicate card id {q["id"]}')
        card_ids.add(q['id']); check_step(q, f'{L["id"]} card {q["id"]}')
        if q['type'] not in ('mcq', 'number', 'sql', 'sheet', 'reveal'): err(f'{q["id"]}: review cards must be quick types')
    lessons.append(L)
ids = {l['id'] for l in lessons}
for lid in base['path'] + base['bonus']:
    if lid not in ids: err(f'path/bonus lesson {lid} has no file')
for s in base['sections']:
    for g in s['gears']:
        for lid in g.get('lessons', []):
            if lid not in ids: err(f'section {s["id"]} gear {g["n"]} lists missing lesson {lid}')

trackdays = []
for tid in base['trackdays_src']:
    td = json.loads((C / 'src' / f'{tid}.json').read_text())
    for i, s in enumerate(td['steps']): check_step(s, f'{tid} step {i + 1}')
    trackdays.append(td)

# gear tests: applied questions kept apart from the review cards, so a test can't be passed by memorising cards
tests = {}
for f in sorted((C / 'src' / 'tests').glob('*.json')):
    T = json.loads(f.read_text()); key = (T['section'], T['gear'])
    sec = sections.get(T['section']); gear = sec and next((g for g in sec['gears'] if g['n'] == T['gear']), None)
    if not gear or not gear.get('lessons'): err(f'{f.name}: no gear {T["gear"]} with lessons in section {T["section"]}'); continue
    if len(T['items']) < 5: err(f'{f.name}: a gear test needs at least 5 questions')
    for i, q in enumerate(T['items']):
        check_step(q, f'{f.name} item {i + 1}')
        if q.get('lesson') not in gear['lessons']: err(f'{f.name} item {i + 1}: lesson must be one of {gear["lessons"]}')
        if q['type'] not in ('mcq', 'number', 'sql', 'sheet', 'measure', 'buckets', 'order'): err(f'{f.name} item {i + 1}: test items must be checkable types')
    tests[key] = T['items']
for s in base['sections']:
    for g in s['gears']:
        if g.get('lessons') and (s['id'], g['n']) not in tests: err(f'section {s["id"]} gear {g["n"]} has lessons but no gear test in content/src/tests')
        if (s['id'], g['n']) in tests: g['test'] = tests[(s['id'], g['n'])]
for s in base['sections']:
    if not s.get('resume') and not s.get('note'): err(f'section {s["id"]} needs a resume line or a note saying why it has none')
if measures: check_measures(measures)

# Python step: js/pyrun.js lists every Pyodide file with its size for the download question and the progress line
listed = {f: int(n) for f, n in re.findall(r"\['([\w.+-]+)', (\d+)\]", (ROOT / 'js' / 'pyrun.js').read_text())}
shipped = {f.name: f.stat().st_size for f in (ROOT / 'vendor' / 'pyodide').iterdir() if f.is_file() and not f.name.startswith('.')}
if listed != shipped: err(f'js/pyrun.js file sizes do not match vendor/pyodide/: {sorted(set(listed.items()) ^ set(shipped.items()))}')

def check_sheets(items):
    """Work out every sheet solution on its own grid with js/formula.js, the engine the player uses, and grade it as a learner's answer."""
    if not items: return
    node, deno, script = node_binary(), shutil.which('deno'), ROOT / 'tools' / 'sheetcheck.mjs'
    if node: cmd = [node, str(script)]
    elif deno: cmd = [deno, 'run', '--quiet', '--no-config', '--no-lock', '--no-prompt', str(script)]
    else:
        err(f'{len(items)} sheet step(s) not checked: tools/sheetcheck.mjs runs each solution with Node.js, and node is not installed. '
            'Install Node.js from nodejs.org (or Deno), then run the build again.'); return
    try:
        p = subprocess.run(cmd, input=json.dumps(items), capture_output=True, text=True, timeout=120, cwd=ROOT)
        found = json.loads(p.stdout) if p.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, ValueError) as e:
        p, found = None, None; why = str(e)
    if found is None:
        why = (p.stderr or p.stdout).strip()[-600:] if p else why
        err(f'sheet steps not checked: {pathlib.Path(cmd[0]).name} could not run tools/sheetcheck.mjs: {why}'); return
    for e in found: err(e)
    print(f'sheet steps: {len(items)} solutions worked out with {pathlib.Path(cmd[0]).name}')
check_sheets(sheet_steps)

if errors:
    print('BUILD FAILED'); [print(' -', e) for e in errors]; sys.exit(1)

course = {k: v for k, v in base.items() if k != 'trackdays_src'}
course['lessons'] = [{**{k: L[k] for k in ('id', 'title', 'section', 'gear', 'minutes', 'resume', 'cards')}, 'quiz': sum(s['type'] != 'read' for s in L['steps'])} for L in lessons]
course['trackdays'] = trackdays
(C / 'course.json').write_text(json.dumps(course, ensure_ascii=False, separators=(',', ':')))
print(f'course.json: {len(lessons)} lessons, {len(card_ids)} review cards, {len(trackdays)} track days')

# ---------- note sheets (A4 PDF for Notability) ----------
NOTE_CSS = """@page{size:A4;margin:0}body{margin:0;font-family:Barlow,sans-serif;color:#1E2428}
.pg{width:210mm;height:297mm;padding:12mm 12mm 10mm;box-sizing:border-box;display:grid;grid-template-rows:auto auto 1fr auto auto;gap:4mm}
.hd{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid var(--tc);padding-bottom:3mm}
.hd h1{font:600 21pt 'Barlow Condensed',sans-serif;margin:0;line-height:1.05}.hd p{margin:0;font-size:9.5pt;color:#59636A}
.meta{font-size:9pt;color:#59636A;text-align:right;white-space:nowrap}.how{font-size:9pt;color:#59636A;margin:0}
.main{display:grid;grid-template-columns:56mm 1fr;gap:4mm;min-height:0}
.box{border:1.4px solid #B9C1BB;border-radius:3mm;padding:3mm;position:relative}.lab{font:600 10.5pt 'Barlow Condensed',sans-serif;color:var(--tc)}
.cues ol{margin:2mm 0 0;padding-left:5mm;font-size:9.5pt}.cues li{margin-bottom:22mm}
.right{display:grid;grid-template-rows:1fr 52mm;gap:4mm}.blurt .lab small{color:#59636A;font:400 8.5pt Barlow}
.lines{position:absolute;inset:10mm 3mm 3mm;background:repeating-linear-gradient(transparent 0 8.4mm,#E4E8E5 8.4mm 8.7mm)}
.row{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.row .box{height:22mm}.can{height:16mm}
.conf{display:flex;gap:3mm;align-items:center;font-size:9pt;color:#59636A}.conf i{width:6mm;height:6mm;border:1.4px solid #B9C1BB;border-radius:50%;display:inline-block;text-align:center;font:600 8pt/6mm Barlow;font-style:normal}"""

def note_html(L):
    t = tracks[sections[L['section']]['track']]
    cues = ''.join(f'<li>{html.escape(q)}</li>' for q in L['cues'])
    return f"""<div class="pg" style="--tc:{t['color']}">
<div class="hd"><div><p>{html.escape(t['title'])}: {html.escape(sections[L['section']]['title'])}, gear {L['gear']}</p><h1>{html.escape(L['title'])}</h1></div>
<div class="meta">Date ________<br>SHIFT note sheet</div></div>
<p class="how">1. Close the lesson and write everything you remember in the big box. 2. Reopen it and fix gaps in a different colour. 3. Answer the cue questions without looking.</p>
<div class="main"><div class="box cues"><div class="lab">Cue questions</div><ol>{cues}</ol></div>
<div class="right"><div class="box blurt"><div class="lab">From memory <small>(write first, check later)</small></div><div class="lines"></div></div>
<div class="box"><div class="lab">Sketch or diagram</div></div></div></div>
<div class="row"><div class="box"><div class="lab">Explain it to a 12-year-old, in two lines</div></div><div class="box"><div class="lab">Links to an earlier lesson</div></div></div>
<div class="row"><div class="box can"><div class="lab">I can now…</div></div><div class="conf">How confident am I? <i>1</i><i>2</i><i>3</i><i>4</i><i>5</i></div></div></div>"""

if '--no-pdf' not in sys.argv:
    from playwright.sync_api import sync_playwright
    fonts = ''.join(f"@font-face{{font-family:'{fam}';src:url('{(ROOT / 'fonts' / f).as_uri()}');font-weight:{w}}}"
                    for fam, f, w in [('Barlow', 'Barlow-Regular.woff2', 400), ('Barlow', 'Barlow-SemiBold.woff2', 600), ('Barlow Condensed', 'BarlowCondensed-SemiBold.woff2', 600)])
    (ROOT / 'notes').mkdir(exist_ok=True)
    tmp = ROOT / 'notes' / '_tmp.html'
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome'); pg = b.new_page()
        for L in lessons:
            tmp.write_text(f'<!doctype html><meta charset="utf-8"><title>{html.escape(L["title"])}: SHIFT note sheet</title><style>{fonts}{NOTE_CSS}</style>{note_html(L)}')
            pg.goto(tmp.as_uri()); pg.wait_for_timeout(150)
            pg.pdf(path=str(ROOT / 'notes' / f"{L['id']}.pdf"), format='A4', print_background=True, prefer_css_page_size=True)
        b.close()
    tmp.unlink()
    print(f'note sheets: {len(lessons)} PDFs')

# ---------- service worker: precache list + version from file hashes ----------
assets = ['./', 'index.html', 'manifest.webmanifest']
for d in ('css', 'js', 'vendor', 'fonts', 'icons', 'art', 'content', 'notes'):
    for f in sorted((ROOT / d).rglob('*')):
        if f.is_file() and not f.name.startswith(('.', '_')) and f.suffix not in ('.txt',) and 'src' not in f.parts and 'pyodide' not in f.parts:  # Python is cached at runtime, on first use
            assets.append(str(f.relative_to(ROOT)))
h = hashlib.sha256()
for a in assets[1:]:
    p = ROOT / a
    if p.is_file(): h.update(p.read_bytes())
version = h.hexdigest()[:10]
sw = (ROOT / 'tools' / 'sw.template.js').read_text().replace('__VERSION__', version).replace('__ASSETS__', json.dumps(assets))
(ROOT / 'sw.js').write_text(sw)
print(f'sw.js: version {version}, {len(assets)} files cached for offline use')
