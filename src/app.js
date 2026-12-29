import { Text, Compartment } from '@codemirror/state';
import { undo, redo, isolateHistory, copyLineDown } from '@codemirror/commands';
import { MergeView, diff } from '@codemirror/merge';
import { openSearchPanel, closeSearchPanel, searchPanelOpen, getSearchQuery, setSearchQuery, SearchQuery } from '@codemirror/search';
import { lastFind } from './find.js';
import {
  EditorState, EditorView, EditorSelection, extensions, language, wrapping, gutters, indentation, indentExtension,
  spelling, whitespace, marks, spellExt, whitespaceExt, marksExt, languageSetup, referenceExtensions, clearFresh,
} from './editor.js';
import { lineNumbers, highlightActiveLineGutter, Decoration } from '@codemirror/view';
import { foldGutter, ensureSyntaxTree } from '@codemirror/language';
import { LANGUAGES, languageLabel } from './languages.js';
import { openPalette, closePalette, paletteOpen, paletteIdle, paletteKind, refreshPalette, takePicked } from './palette.js';
import { drawPage, turnPage } from './page.js';
import matcher from '../match.js';
import { detectEol, detectIndent, basename, dirname, relativeTo, fuzzy, languageFor, countWords, countChars, mixedEol, markToggle, imageName, sizeLabel, whenLabel, saveFilters, withExtension, noteName, smallestEdit, relUrl, readStack, agoLabel, clock, dayGroup, firstWords, snippet } from './util.js';
import { isColour, isDarkPaper, ownColours } from './colour.js';
import { docHtml, docxParts, markdownText, parseCsv, csvToJson, jsonToCsv, formatJson, bodyHtml, PAGE } from './export.js';

const api = window.recto;
const $ = s => document.querySelector(s);
const tabsEl = $('#tabs');
const statusEl = $('#status');
const sidebarEl = $('#sidebar');
const previewEl = $('#preview');
const emptyEl = $('#empty');
const paneEl = $('#pane');

// ---------- state ----------
let settings = {
  theme: 'system', fontSize: 17, wrap: false, lineNums: true, leftHidden: false, where: 'recent', preview: false, turn: true,
  folder: null, recent: [], recentAt: {}, recentFolders: [], usedCommands: [], codeFont: '', trimOnSave: true, spellcheck: true, showWhitespace: false, saveOnBlur: false, tone: 'mono', paper: '', ink: '',
  layout: 'classic', prevLayout: 'classic', font: 'sans', proseLineNums: false, startBlank: false,
  history: true, quickNote: true, background: false, autoUpdate: true,
  keepDrafts: true, measure: true, quietMarks: true, webImages: false,
};
let systemDark = false;
let docs = [];
let active = null;
let nextId = 1;
let closedStack = [];
let folderFiles = null;
let zen = false;
const expanded = new Set();

const view = new EditorView({ parent: $('#editor') });

const stateOf = d => (d === active ? view.state : d.state);
const textOf = d => stateOf(d).doc;
// The first run opens a short note, so there's something to try the buttons on. Left as it is, it doesn't count as unsaved, so closing it never asks.
const WELCOME = `# Welcome to Recto

Hey, thanks for giving it a go. This is a normal note, so type over it, save it or close it.

## A few things to try

- The **left page** has everything in it. Click a file to open it, or a heading to jump to it.
- \`Ctrl+P\` finds a file by its name, or by any words you wrote in it. The arrow keys show you each one before you open it.
- \`Ctrl+Shift+P\` has all the commands, so type what you want to do.
- **Preview** at the top right shows this note as a printed page, and **Export** saves it as a PDF, a web page or a Word document.
- \`Ctrl+K\` then \`B\` hides the left page, and \`F11\` hides everything but the words.

That's about it. Have fun.
`;
const samePath = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const isEdited = d => !!d.path && !d.view && !textOf(d).eq(d.saved);
// A file that's been deleted counts as unsaved: this tab is the last copy.
const isDirty = d => (d.view ? false : d.path ? !!d.missing || !textOf(d).eq(d.saved) : textOf(d).length > 0 && !(d.title === 'Welcome.md' && textOf(d).toString() === WELCOME));
// An unsaved note goes by its first line, so a row of them can be told apart.
const docName = d => (d.path ? basename(d.path) : d.title || noteName(textOf(d).iterLines(1, Math.min(6, textOf(d).lines + 1))) || 'untitled');

function makeState(d, text, selection) {
  return EditorState.create({
    doc: text,
    selection,
    extensions: extensions({ lang: d.lang, wrap: d.wrap, lineNums: lineNumsFor(d), indent: d.indent, spell: spells(d), ws: settings.showWhitespace, quiet: hidesMarks(d), onUpdate }),
  });
}

// ---------- split view: a read-only second pane ----------
let splitDoc = null;
const sideEl = $('#side');
const side = new EditorView({ parent: sideEl.querySelector('.side-ed') });
sideEl.querySelector('button').addEventListener('click', () => setSplit(null));

function setSplit(d) {
  splitDoc = d;
  renderSplit();
  scheduleSession();
}

function renderSplit() {
  if (splitDoc && !docs.includes(splitDoc)) splitDoc = null;
  const on = !!splitDoc && !!active && !showsViewer(active) && !active.view;
  paneEl.classList.toggle('split', on);
  document.body.classList.toggle('with-split', on);
  layoutLeft();
  lineUp();
  renderTools();
  sideEl.hidden = !on;
  if (!on) return;
  sideEl.querySelector('span').textContent = `${docName(splitDoc)} (read only)`;
  sideEl.classList.toggle('prose', PROSE.has(splitDoc.lang));
  const text = textOf(splitDoc);
  if (side.dom.dataset.doc !== String(splitDoc.id)) {
    side.dom.dataset.doc = splitDoc.id;
    side.setState(EditorState.create({ doc: text, extensions: referenceExtensions({ lang: splitDoc.lang, wrap: splitDoc.wrap || settings.layout === 'page', quiet: hidesMarks(splitDoc) }) }));
  } else if (!side.state.doc.eq(text)) {
    side.dispatch({ changes: { from: 0, to: side.state.doc.length, insert: text } });
  }
}

function splitPicker() {
  const others = () => docs.filter(d => !d.view);
  openPalette({
    placeholder: 'Show which file beside this one?',
    source: q => others()
      .map(d => ({ label: d === active ? `${docName(d)} (this file, second view)` : docName(d), run: () => setSplit(d) }))
      .filter(i => i.label.toLowerCase().includes(q.toLowerCase())),
  });
}

function onUpdate(u) {
  if (u.docChanged && splitDoc === active && side.state.doc.length === u.startState.doc.length) side.dispatch({ changes: u.changes });
  if (u.docChanged) {
    renderTabs();
    scheduleSession();
    if (previews(active)) schedulePreview();
  }
  if (u.docChanged || u.selectionSet) renderStatus();
}

// ---------- tabs ----------
const PROSE = new Set(['markdown', 'text']);
// Spellcheck only prose; squiggles under every variable name would drive you mad.
const spells = d => settings.spellcheck && PROSE.has(d.lang);
// Notes and letters don't need line numbers; code does. Each kind keeps its own setting.
const lineNumsFor = d => (PROSE.has(d.lang) ? settings.proseLineNums : settings.lineNums);

const hidesMarks = d => settings.quietMarks && d.lang === 'markdown';

// Everything a tab's look depends on that can change while it sits in the background.
function docEffects(d) {
  return [
    wrapping.reconfigure(d.wrap || zen || settings.layout === 'page' ? EditorView.lineWrapping : []),
    gutters.reconfigure(zen ? [] : gutterExt(d)),
    spelling.reconfigure(spellExt(spells(d))),
    whitespace.reconfigure(whitespaceExt(settings.showWhitespace)),
    marks.reconfigure(marksExt(hidesMarks(d))),
  ];
}

function toggleWrap() {
  if (!active) return;
  active.wrap = !active.wrap;
  applySettings();
  flash(active.wrap ? 'Wrap on' : 'Wrap off');
  renderStatus();
  scheduleSession();
}

function newDoc({ path = null, text = '', lang, saved, eol = '\r\n', encoding = 'utf8', bom = false, mtime = 0, title = null, selection, wrap, table } = {}) {
  const d = { id: nextId++, path, title, eol, encoding, bom, mtime, table, scroll: 0 };
  d.lang = lang || languageFor(path || title, text);
  // Prose wraps by default; code follows the setting. Alt+Z flips it per tab.
  d.wrap = wrap ?? (PROSE.has(d.lang) || settings.wrap);
  d.indent = detectIndent(text, { tabs: false, size: d.lang === 'python' ? 4 : 2 });
  d.state = makeState(d, text, selection);
  d.saved = saved !== undefined ? Text.of(saved.split('\n')) : d.state.doc; // '' is a real answer: an empty file
  return d;
}

const turns = d => !!d && !d.compare && d.view !== 'pdf';
function activate(d, { focus = true } = {}) {
  hidePeek();
  if (restored && settings.turn && d !== active && turns(d) && turns(active)) turnPage(paneEl, docs.indexOf(d) > docs.indexOf(active), () => show(d, focus));
  else show(d, focus);
}

function show(d, focus) {
  const was = active;
  if (was && was !== d) {
    if (searchPanelOpen(view.state)) closeSearchPanel(view); // Find belongs to the page you had it open on
    was.state = view.state;
    was.scroll = view.scrollDOM.scrollTop;
  }
  active = d;
  if (d) {
    // Re-activating the open tab keeps what's in the editor; d.state is only a copy from when it last went to the back.
    if (d !== was) view.setState(d.state);
    // Settings may have changed while this tab was in the background.
    view.dispatch({ effects: docEffects(d) });
    requestAnimationFrame(() => { view.scrollDOM.scrollTop = d.scroll; });
  }
  emptyEl.hidden = !!d;
  renderViewer();
  renderSplit();
  // Focus only once the editor is visible, or the first file from the welcome screen gets no cursor.
  if (d && focus && !$('#editor').hidden) view.focus();
  renderTabs();
  renderStatus();
  renderSidebar();
  layoutPreview();
  scheduleSession();
}

function gutterExt(d) {
  return lineNumsFor(d) ? [lineNumbers(), highlightActiveLineGutter(), foldGutter({ openText: '⌄', closedText: '›' })] : [];
}

// The Open list on the left page: the file you're in at the top with what's inside it, then the others.
let tabsKey = '';
function renderTabs() {
  document.title = active ? `${docName(active)} · Recto` : 'Recto';
  const names = docs.map(docName);
  // Typing calls this on every key, so nothing is rebuilt until something you can see has changed.
  // A new note is named by its first line, so its own name is put in place below instead.
  const naming = active && !active.path;
  const key = JSON.stringify([new Date().toDateString(), docs.map((d, i) => [d.id, d === active && naming ? '' : names[i], isDirty(d), !!d.pinned, d === active, stale(d), d.path, d.mtime, d === active ? '' : wordsOf(d)])]);
  if (key !== tabsKey) {
    tabsKey = key;
    buildTabs(names);
    renderWhere();
    renderEdges();
    renderDays();
  } else if (naming) {
    const name = docName(active), row = tabsEl.querySelector('.tab.active');
    if (row && row.title !== name) { row.title = row.querySelector('.name').textContent = name; row.querySelector('.close').setAttribute('aria-label', `Close ${name}`); renderWhere(); }
  }
  scheduleMap();
}
const stale = d => !!(d.changedOnDisk || d.missing);

// The first line of a file worth showing, kept until its text changes.
function wordsOf(d) {
  if (d.view) return d.view === 'pdf' ? 'PDF' : 'Picture';
  const doc = textOf(d);
  if (d.words?.doc !== doc) d.words = { doc, text: firstWords(doc.iterLines(1, Math.min(30, doc.lines + 1)), d.path || d.title ? '' : docName(d)) };
  return d.words.text;
}

// One row of the list: the file's little page, its name, a line about it, and when.
function card({ cls = '', name, words, when, tip, big = false, pinned = false, lines, code }) {
  const el = document.createElement('div');
  el.className = 'card ' + cls;
  el.title = tip || name;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  const page = document.createElement('span');
  page.className = 'mini' + (pinned ? ' ribbon' : '');
  const canvas = document.createElement('canvas');
  Object.assign(canvas.dataset, big ? { w: 84, h: 112 } : { w: 36, h: 48 });
  page.append(canvas);
  if (lines) drawPage(canvas, lines, { code, ...pen() });
  const about = document.createElement('span');
  about.className = 'about';
  const n = document.createElement('span'), w = document.createElement('span'), t = document.createElement('span');
  n.className = 'name'; w.className = 'words'; t.className = 'when';
  n.textContent = name; w.textContent = words; t.textContent = when;
  about.append(n, w);
  el.append(page, about, t);
  return el;
}
const linesOf = doc => ({ count: doc.lines, at: n => doc.line(n).text });
const linesIn = text => { const l = text.split('\n'); return { count: l.length, at: n => l[n - 1] }; };
let inkNow = null; // the colour and font the little pages are drawn in; cleared when the look changes
const pen = () => (inkNow ??= { colour: getComputedStyle(document.documentElement).getPropertyValue('--text').trim(), font: getComputedStyle(document.body).fontFamily });

function buildTabs(names) {
  const focused = tabsEl.contains(document.activeElement) && document.activeElement.dataset.id;
  tabsEl.textContent = '';
  if (docs.length > (active ? 1 : 0)) tabsEl.append(Object.assign(document.createElement('h3'), { textContent: 'Open' }));
  docs.forEach((d, i) => {
    const on = d === active, twin = d.path && names.filter(n => n === names[i]).length > 1;
    const folder = d.path ? basename(dirname(d.path)) || dirname(d.path) : '';
    const tab = card({
      cls: 'tab' + (on ? ' active' : '') + (isDirty(d) ? ' dirty' : '') + (d.pinned ? ' pinned' : '') + (stale(d) ? ' stale' : ''),
      name: names[i], big: on, pinned: d.pinned, tip: d.path,
      // Two files with the same name: the folder tells them apart, so it goes before the words.
      words: on ? [d.path ? `In ${folder}` : 'Not saved yet', d.pinned && 'pinned'].filter(Boolean).join(', ') : twin ? `${folder} · ${wordsOf(d)}` : wordsOf(d),
      when: isDirty(d) ? 'Not saved' : d.path ? agoLabel(d.mtime) : '',
      lines: d.view ? null : linesOf(textOf(d)), code: !PROSE.has(d.lang),
    });
    tab.dataset.id = d.id;
    tab.draggable = true;
    if (on) tab.setAttribute('aria-current', 'page');
    const close = document.createElement('button');
    close.className = 'close';
    close.tabIndex = -1;
    close.title = 'Close (Ctrl+W)';
    close.setAttribute('aria-label', `Close ${names[i]}`);
    close.addEventListener('click', e => { e.stopPropagation(); if (!d.pinned) closeDoc(d); });
    tab.append(close);
    tab.addEventListener('mousedown', e => {
      if (e.button === 1) { e.preventDefault(); if (!d.pinned) closeDoc(d); }
    });
    // On click, not mousedown: a press that turns into a drag moves the file up or down the list instead.
    // Only the first click of a double click: the list moves under the mouse, so the second would land on another file.
    if (!on) tab.addEventListener('click', e => { if (e.detail < 2) turnTo(d); });
    tab.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === tab) { e.preventDefault(); turnTo(d); } });
    tab.addEventListener('contextmenu', e => { e.preventDefault(); tabMenu(d, e.clientX, e.clientY); });
    tab.addEventListener('dragstart', e => { e.dataTransfer.setData('recto/tab', String(d.id)); e.dataTransfer.effectAllowed = 'move'; });
    tab.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('recto/tab')) { e.preventDefault(); e.stopPropagation(); } });
    tab.addEventListener('drop', e => {
      const id = Number(e.dataTransfer.getData('recto/tab'));
      if (!id) return;
      e.preventDefault(); e.stopPropagation();
      const from = docs.findIndex(x => x.id === id);
      const [moved] = docs.splice(from, 1);
      docs.splice(docs.indexOf(d) + (from <= docs.indexOf(d) ? 1 : 0), 0, moved);
      keepPinnedFirst();
      renderTabs();
      scheduleSession();
    });
    if (on && !d.view) {
      // The band shows what's on screen. Click anywhere on the little page to go there.
      const page = tab.querySelector('.mini');
      page.append(Object.assign(document.createElement('i'), { className: 'band' }));
      page.title = 'Click to go to that part';
      page.addEventListener('click', e => {
        const y = e.clientY - page.getBoundingClientRect().top, spot = mapSpots.find(([, , end]) => end >= y) || mapSpots.at(-1);
        if (spot && !showsViewer(active)) jumpTo(spot[0], 'center');
      });
    }
    tabsEl.append(tab);
  });
  if (active) { tabsEl.append(Object.assign(document.createElement('div'), { id: 'toc', className: 'toc' })); renderToc(); }
  if (focused) tabsEl.querySelector(`[data-id="${focused}"]`)?.focus();
}

// Picked from the list: turn to it, and put the left page away again if it was only out for a moment.
function turnTo(d) {
  if (leftOver) restLeft();
  $('#recent').scrollTop = 0;
  activate(d);
}

// ---------- what's inside the file ----------
let mapFrame = 0, mapSpots = [], tocTimer = 0, tocFor = null;
function scheduleMap() { mapFrame ||= requestAnimationFrame(() => { mapFrame = 0; drawMap(); }); }

const seenLines = () => {
  const top = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top), at = h => view.state.doc.lineAt(view.lineBlockAtHeight(h).from).number;
  return { from: at(top), to: at(top + view.scrollDOM.clientHeight - 4), mark: at(top + 90) };
};

function drawMap() {
  const d = active, page = tabsEl.querySelector('.tab.active .mini');
  if (!d || d.view || !page || $('#files').hidden || leftEl.inert) return;
  const doc = view.state.doc, seen = showsViewer(d) ? null : seenLines();
  const r = drawPage(page.firstChild, linesOf(doc), { code: !PROSE.has(d.lang), seen, ...pen() });
  mapSpots = r.spots;
  const band = page.querySelector('.band'), all = !r.band || (seen.from === 1 && seen.to === doc.lines);
  band.hidden = all;
  if (!all) { band.style.top = r.band.top + 'px'; band.style.height = Math.max(6, r.band.bottom - r.band.top) + 'px'; }
  // Contents are read again when you pause, since that means going through the whole file.
  if (tocFor !== doc) { clearTimeout(tocTimer); tocTimer = setTimeout(renderToc, 200); }
  let here = null;
  const rows = [...tabsEl.querySelectorAll('.toc .row')];
  if (seen) for (const row of rows) if (Number(row.dataset.line) <= seen.mark) here = row;
  for (const row of rows) row.classList.toggle('here', row === here);
  const box = $('#toc');
  if (here && box && !box.matches(':hover')) { const y = here.offsetTop - box.offsetTop; if (y < box.scrollTop || y > box.scrollTop + box.clientHeight - 30) box.scrollTop = y - box.clientHeight / 2; }
}
view.scrollDOM.addEventListener('scroll', scheduleMap, { passive: true });

function renderToc() {
  const box = $('#toc');
  if (!box || !active) return;
  tocFor = view.state.doc;
  box.textContent = '';
  if (active.view || active.lang === 'text' || isCsv(active) || tocFor.lines > 20000) return;
  symbols().slice(0, 400).forEach((s, i) => {
    const row = document.createElement('button'), depth = s.name.length - s.name.trimStart().length;
    row.className = 'row';
    row.type = 'button';
    row.dataset.line = s.line;
    row.style.paddingLeft = Math.min(depth, 6) * 8 + 'px';
    for (const [cls, text] of [['n', s.name.trim()], ['dots', ''], ['r', i ? s.line : `line ${s.line}`]]) row.append(Object.assign(document.createElement('span'), { className: cls, textContent: text }));
    row.addEventListener('click', () => { if (leftOver) restLeft(); if (showsViewer(active)) toggleTable(); jumpTo(s.line); });
    box.append(row);
  });
  scheduleMap();
}

function jumpTo(n, y = 'start') {
  const line = view.state.doc.line(Math.min(n, view.state.doc.lines));
  view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y, yMargin: y === 'start' ? 24 : 0 }) });
  view.focus();
}

// ---------- files from before, by the day you last had them ----------
const heads = new Map(); // path -> { text, mtime, missing }: the top of each file
let drafts = [], draftsStale = true, draftsSoon = null, daysKey = '', daysRound = 0;
async function renderDays() {
  const round = ++daysRound;
  if (draftsStale) { draftsStale = false; draftsSoon = api.listDrafts(); }
  drafts = await draftsSoon; // every round waits for it, or a second one would draw without them
  if (round !== daysRound) return;
  const shut = settings.recent.filter(p => !docs.some(d => samePath(d.path, p)));
  const unread = shut.filter(p => !heads.has(p.toLowerCase()));
  if (unread.length) await readHeads(unread);
  if (round !== daysRound) return;
  const list = [
    ...shut.filter(p => !heads.get(p.toLowerCase())?.missing).map(p => ({ path: p, time: settings.recentAt[p.toLowerCase()] || 0, text: heads.get(p.toLowerCase())?.text || '' })),
    ...drafts.map(draft => ({ draft, time: draft.time, text: draft.text })),
  ].sort((a, b) => b.time - a.time);
  const key = JSON.stringify([list.map(i => [i.path || i.draft.id, i.time, i.text.length, i.text.slice(0, 200)]), docs.length > 0, new Date().toDateString()]);
  const box = $('#days');
  if (key === daysKey) return;
  daysKey = key;
  box.textContent = '';
  let group = '';
  for (const it of list) {
    const g = dayGroup(it.time);
    if (g !== group) box.append(Object.assign(document.createElement('h3'), { textContent: group = g }));
    const rows = it.text.split('\n', 40), title = it.draft && (it.draft.title || noteName(rows) || 'untitled');
    const el = card({
      cls: 'past', name: it.path ? basename(it.path) : title, tip: it.path || 'A note you closed without saving. Kept for 30 days',
      words: it.draft ? 'Closed draft' : firstWords(rows) || nearby(it.path), when: g === 'Yesterday' ? clock(it.time) : agoLabel(it.time), // the heading has said the day
      lines: linesIn(it.text), code: !PROSE.has(it.draft ? it.draft.lang || 'text' : languageFor(it.path, it.text)),
    });
    const go = () => { if (leftOver) restLeft(); if (it.draft) openDraft(it.draft); else openPath(it.path); $('#recent').scrollTop = 0; };
    el.addEventListener('click', e => { if (e.detail < 2) go(); });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: 'Open', run: go },
        it.path && '-',
        it.path && { label: 'Copy path', run: () => copyPath(it.path) },
        it.path && { label: 'Show in File Explorer', run: () => api.reveal(it.path) },
        it.path && { label: 'Remove from this list', run: () => pruneRecent(it.path) },
      ]);
    });
    box.append(el);
  }
  if (!list.length && !docs.length) box.append(Object.assign(document.createElement('p'), { className: 'none', textContent: 'Files you open will be listed here.' }));
}
async function readHeads(paths) {
  for (const h of await api.fileHeads(paths)) heads.set(h.path.toLowerCase(), h);
  for (const p of paths) if (!heads.has(p.toLowerCase())) heads.set(p.toLowerCase(), {});
}
// Back from another app, which may have changed some of them.
window.addEventListener('focus', async () => {
  if (!restored) return;
  await readHeads(settings.recent.filter(p => !docs.some(d => samePath(d.path, p))));
  renderDays();
});

// The thin edges at each side: the files before and after the one you're in.
function renderEdges() {
  const at = docs.indexOf(active);
  for (const [id, n] of [['#before', at], ['#after', at < 0 ? 0 : docs.length - 1 - at]]) {
    const el = $(id), want = Math.min(6, Math.max(0, n));
    while (el.children.length > want) el.lastChild.remove();
    while (el.children.length < want) el.append(document.createElement('i'));
  }
}

const whereEl = $('#where');
// Short of room, the folder gives way before the file's name does.
function nameHead(text) {
  const cut = text.lastIndexOf(' \\ ') + 3;
  whereEl.replaceChildren(...(cut > 2 ? [text.slice(0, cut), text.slice(cut)] : [text]).map(t => Object.assign(document.createElement('span'), { textContent: t })));
}
function renderWhere() {
  const d = active;
  lineUp();
  nameHead(!d ? '' : d.path ? d.path.split(/[\\/]/).slice(-2).join(' \\ ') : docName(d));
  whereEl.title = d?.path ? `${d.path}\nClick to show in File Explorer` : '';
}
whereEl.addEventListener('click', () => active?.path && api.reveal(active.path));
whereEl.addEventListener('contextmenu', e => { e.preventDefault(); if (active) tabMenu(active, e.clientX, e.clientY); });

// ---------- the left page ----------
const leftEl = $('#left');
let resting = 'files'; // what it rests on: files, find or settings. The list (palette.js) sits over any of them.
let leftOver = false; // out for a moment although it's hidden, you're in focus mode, or there's no room for two pages
const hasRoom = () => innerWidth >= (document.body.matches('.with-preview, .with-split') ? 1240 : 760);
const leftShown = () => leftOver || (!settings.leftHidden && !zen && hasRoom());

function layoutLeft() {
  const room = hasRoom(), shown = leftShown();
  document.body.classList.toggle('shut', !shown || !room);
  document.body.classList.toggle('over', shown && !room);
  leftEl.inert = !shown;
  scheduleMap();
}
function lineUp() {
  const d = active, words = !d || (PROSE.has(d.lang) && !settings.proseLineNums && !showsViewer(d) && !splitDoc);
  document.body.classList.toggle('centred', words && settings.measure && settings.layout === 'classic' && !previews(d));
}
function renderSide() {
  const at = paletteOpen() ? 'files' : resting, lit = paletteKind() === 'commands' ? 'commands' : at;
  $('#palette').hidden = at !== 'files';
  $('#files').hidden = at !== 'files' || (paletteOpen() && !paletteIdle());
  $('#find').hidden = at !== 'find';
  prefsEl.hidden = at !== 'settings';
  document.body.classList.toggle('hunting', at === 'find' || (paletteOpen() && !paletteIdle())); // a small window makes room for what was found
  for (const b of leftEl.querySelectorAll('[data-side]')) { b.classList.toggle('on', b.dataset.side === lit); b.setAttribute('aria-pressed', b.dataset.side === lit); }
  scheduleMap();
}
function bringLeft() { if (!leftShown()) leftOver = true; layoutLeft(); renderSide(); }
function restLeft() { leftOver = false; layoutLeft(); renderSide(); }
function goSide(to) {
  if (to !== 'find' && active && searchPanelOpen(view.state)) closeSearchPanel(view);
  resting = to;
  renderSide();
}
function toggleLeft() {
  if (leftOver) restLeft();
  else if (zen || !hasRoom()) bringLeft();
  else setSetting('leftHidden', !settings.leftHidden);
  if (active && !leftShown()) view.focus(); // the button you pressed may have gone with it
}
document.addEventListener('palette-open', bringLeft);
document.addEventListener('palette-idle', () => { hidePeek(); renderSide(); });
document.addEventListener('palette-nothing', hidePeek);
document.addEventListener('palette-wanted', () => openGoTo());
document.addEventListener('palette-down', () => tabsEl.parentElement.querySelector('.card:not(.active)')?.focus());
document.addEventListener('find-open', () => { resting = 'find'; bringLeft(); });
document.addEventListener('find-closed', () => { if (resting !== 'find') return; resting = 'files'; restLeft(); });
$('#recent').addEventListener('keydown', e => {
  if (!e.target.matches('.card') || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault();
  const all = [...e.currentTarget.querySelectorAll('.card')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top); // the one you're in is drawn first
  const to = all[all.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (to) to.focus(); else if (e.key === 'ArrowUp') $('#palette input').focus();
});
$('#sides').addEventListener('click', e => {
  const to = e.target.closest('[data-side]')?.dataset.side;
  if (to === 'files') { closePalette(); goSide('files'); bringLeft(); openGoTo(); }
  if (to === 'commands') openCommands();
  if (to === 'find') { if (active) findInTab(); else flash('Open a file first, then search in it'); }
});
$('.end').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b?.dataset.act === 'new') { if (leftOver) restLeft(); newFile(); }
  if (b?.dataset.act === 'open') openDialog();
  if (b?.dataset.side === 'settings') { if (resting === 'settings' && !paletteOpen()) closePrefs(); else openPrefs(); }
});
$('#brand').addEventListener('click', toggleLeft);
$('#show-left').addEventListener('click', toggleLeft);
window.addEventListener('mousedown', e => { if (leftOver && !leftEl.contains(e.target) && !menuEl.contains(e.target) && !peekEl.contains(e.target) && !e.target.closest('dialog, #show-left')) restLeft(); }, true);
window.addEventListener('resize', layoutLeft);
$('.two').addEventListener('click', e => {
  const to = e.target.closest('[data-where]')?.dataset.where;
  if (to) setWhere(to);
});
function setWhere(to) {
  settings.where = to;
  api.saveSettings({ where: to });
  renderWhich();
}
function renderWhich() {
  const folder = settings.where === 'folder';
  $('#recent').hidden = folder;
  sidebarEl.hidden = !folder;
  for (const b of document.querySelectorAll('[data-where]')) { b.classList.toggle('on', b.dataset.where === settings.where); b.setAttribute('aria-pressed', b.dataset.where === settings.where); }
  renderSidebar();
}

// ---------- a look at a file before you open it ----------
const peekEl = $('#peek'), spot = new Compartment(), peeks = new Map();
let peekView = null, peeked = null, peekRound = 0;
// A click on the page being shown opens it. The scrollbar still scrolls.
peekEl.addEventListener('mousedown', e => { if (e.target.closest('.cm-content')) e.stopPropagation(); e.preventDefault(); }, true);
peekEl.addEventListener('click', async e => {
  if (e.target.closest('.cm-content') === null) return;
  const at = peekView.posAtCoords({ x: e.clientX, y: e.clientY }, false), size = peekView.state.doc.length;
  await takePicked();
  // The cursor goes where you clicked. With the found word selected instead, the next key would wipe it.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (active && !showsViewer(active) && view.state.doc.length === size) { view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) }); view.focus(); }
  }));
});
async function peek({ doc, path, draft, line = 0, hits = [] }) {
  const round = ++peekRound;
  let text, lang, name, key;
  if (doc) {
    if (doc.view || (doc === active && !line)) return hidePeek();
    [text, lang, name, key] = [textOf(doc), doc.lang, docName(doc), textOf(doc)];
  } else if (draft) [text, lang, name, key] = [draft.text, draft.lang || 'text', draft.title || noteName(draft.text.split('\n', 6)) || 'untitled', draft.id];
  else {
    if (/^[\\/]{2}/.test(path)) return hidePeek(); // a network drive can take seconds to answer
    await new Promise(done => setTimeout(done, 50)); // running down the list doesn't read every file on the way
    if (round !== peekRound) return;
    if (!peeks.has(path)) peeks.set(path, await api.readFile(path, { max: 2e6 }));
    if (round !== peekRound) return;
    const f = peeks.get(path);
    if (f.error || f.view || f.dir) return hidePeek();
    text = (f.content ?? f.extracted).replace(/\r\n?/g, '\n');
    [lang, name, key] = [f.extracted === undefined ? languageFor(path, text) : 'text', path.split(/[\\/]/).slice(-2).join(' \\ '), path];
  }
  peekEl.hidden = false; // shown first, or the editor in it can't measure itself
  document.body.classList.add('peeking');
  if (peeked !== key) {
    peeked = key;
    peekView ??= new EditorView({ parent: peekEl });
    peekEl.classList.toggle('prose', PROSE.has(lang));
    peekView.setState(EditorState.create({ doc: text, extensions: [referenceExtensions({ lang, wrap: PROSE.has(lang) || settings.wrap || settings.layout === 'page', quiet: settings.quietMarks && lang === 'markdown' }), spot.of([])] }));
  }
  nameHead(name);
  const at = line ? peekView.state.doc.line(Math.min(line, peekView.state.doc.lines)) : null;
  const marks = at ? [Decoration.line({ class: 'cm-found' }).range(at.from), ...hits.filter(([a]) => at.from + a < at.to).map(([a, b]) => Decoration.mark({ class: 'cm-hit' }).range(at.from + a, Math.min(at.from + b, at.to)))] : [];
  peekView.dispatch({ effects: [spot.reconfigure(EditorView.decorations.of(Decoration.set(marks, true))), EditorView.scrollIntoView(at ? Math.min(at.from + (hits[0]?.[0] ?? 0), at.to) : 0, { y: at ? 'center' : 'start' })] });
}
function hidePeek() {
  peekRound++;
  if (peekEl.hidden) return;
  peekEl.hidden = true;
  document.body.classList.remove('peeking');
  renderWhere();
}

// Pinned tabs sit at the left. The sort is stable, so the order inside each group stays as it was.
function keepPinnedFirst() {
  docs.sort((a, b) => Boolean(b.pinned) - Boolean(a.pinned));
}

function togglePin(d = active) {
  if (!d) return;
  d.pinned = !d.pinned;
  keepPinnedFirst();
  renderTabs();
  scheduleSession();
}

// Close these tabs one by one (asking about unsaved ones), skipping pinned tabs.
async function closeEach(list) {
  for (const t of list.filter(x => !x.pinned)) if (!(await closeDoc(t))) break;
}

// Recto's own question box. Answers 0 save, 1 the other choice, 2 cancel; Esc counts as cancel.
const unsavedEl = $('#unsaved');
// With two answers that come to the same thing, `two` leaves Cancel out. Esc still means it.
function ask(question, name, detail, save, no, two = false) {
  const [before, after] = question.split('*');
  unsavedEl.querySelector('.q').replaceChildren(before, Object.assign(document.createElement('em'), { textContent: name }), after);
  unsavedEl.querySelector('.d').textContent = detail;
  unsavedEl.querySelector('.go').textContent = save;
  unsavedEl.querySelector('[value=no]').textContent = no;
  unsavedEl.querySelector('[value=cancel]').hidden = two;
  return new Promise(resolve => {
    unsavedEl.addEventListener('close', () => { backToWords(); resolve({ save: 0, no: 1 }[unsavedEl.returnValue] ?? 2); }, { once: true });
    unsavedEl.returnValue = '';
    unsavedEl.showModal();
    unsavedEl.querySelector('.go').focus();
  });
}

const askUnsaved = d => (d.missing
  ? ask('Save * again?', docName(d), 'It was deleted outside Recto, so this is the last copy.', 'Save', "Don't save")
  : ask('Save changes to *?', docName(d), settings.keepDrafts ? "If you don't, Ctrl+Shift+T brings it back for the next 30 days." : "Your changes are lost if you don't save them.", 'Save', "Don't save"));

async function closeDoc(d, { ask: asking = true } = {}) {
  if (d.closing) return false; // a second Ctrl+W while the first is still asking or saving
  let draft = null;
  if (asking && isDirty(d)) {
    d.closing = true;
    try {
      activate(d);
      const r = await askUnsaved(d);
      if (r === 2) return false;
      if (r === 0 && !(await save(d))) return false;
      if (r === 0 && isDirty(d)) return false; // you typed more while it was saving
      if (r === 1 && settings.keepDrafts) {
        const text = textOf(d).toString();
        draft = await api.keepDraft({ title: d.path ? basename(d.path) : d.title, lang: d.lang, text });
        // Promised for 30 days, but too long to keep or the disk said no: ask again rather than drop it.
        if (!draft && text.trim() && (await ask('Close * for good?', docName(d), "Recto couldn't keep a copy of this one, so its unsaved words would be lost.", 'Keep it open', 'Close it', true)) !== 1) return false;
      }
    } finally { d.closing = false; }
  }
  const i = docs.indexOf(d);
  if (i < 0) return true;
  const { anchor, head } = stateOf(d).selection.main;
  if (draft) { closedStack.push({ draft, anchor, head }); draftsStale = true; }
  else if (d.path) closedStack.push({ path: d.path, anchor, head });
  docs.splice(i, 1);
  if (d.path) { heads.delete(d.path.toLowerCase()); if (settings.recent.some(p => samePath(p, d.path))) stampRecent(d.path); }
  if (d === active) {
    if (searchPanelOpen(view.state)) closeSearchPanel(view); // its Replace buttons would go on working on a closed file
    active = null;
    activate(docs[Math.min(i, docs.length - 1)] || null);
  } else renderTabs();
  renderSplit();
  watchOpenFiles();
  scheduleSession();
  return true;
}

// Ctrl+W and the Close tab command. A pin is there to stop exactly this.
function closeActive() {
  if (!active) return;
  if (active.pinned) return flash('This file is pinned. Right-click it in the list to unpin or close it');
  closeDoc(active);
}

function cycle(step) {
  if (docs.length < 2) return;
  const i = docs.indexOf(active);
  activate(docs[(i + step + docs.length) % docs.length]);
}

// ---------- files ----------
function newFile() {
  const d = newDoc({ eol: '\r\n' });
  docs.push(d);
  activate(d);
}

function isBlankUntitled(d) {
  return d && !d.path && !isDirty(d);
}

async function openPath(p, { focus = true, line, asText = false } = {}) {
  const already = () => {
    const open = docs.find(d => samePath(d.path, p));
    if (open) { activate(open, { focus }); if (line) goToLine(line); }
    return open;
  };
  if (already()) return active;
  // A slow disk or network drive gets a note, so it doesn't look like nothing happened.
  const slow = setTimeout(() => flash('Opening…'), 300);
  const r = await api.readFile(p, { asText });
  clearTimeout(slow);
  if (r.dir) { setFolder(p); return null; }
  if (r.error) {
    toast(`${basename(p)}: ${r.error}`);
    if (r.missing) pruneRecent(p);
    return null;
  }
  // Building the editor for a big file freezes the window for a moment. Show the note first.
  if (r.content && r.content.length > 2e6) {
    flash('Opening a big file…');
    await new Promise(done => setTimeout(done, 60));
  }
  if (already()) return active; // opened twice in a hurry: the other one got here first
  awayTabs = awayTabs.filter(s => !samePath(s.path, p)); // its drive is back, and here it is
  let d;
  if (r.view) {
    // Images and PDFs are shown, not edited.
    d = newDoc({ path: p, lang: 'text', mtime: r.mtime });
    d.view = r.view;
    d.url = r.url;
  } else if (r.extracted !== undefined) {
    // A Word file opens as its words in a new untitled tab. The .docx itself is never touched.
    // Its words are here already, unless they've been saved elsewhere or Word has changed the file since.
    const same = docs.find(x => !x.path && samePath(x.source, p) && x.sourceTime === r.mtime);
    if (same) { activate(same, { focus }); return same; }
    d = newDoc({ text: r.extracted.replace(/\r\n?/g, '\n'), title: basename(p).replace(/\.[^.]+$/, '') + '.txt' });
    d.source = p;
    d.sourceTime = r.mtime;
    d.near = dirname(p);
    flash('Text from the Word file. Save it wherever you like');
  } else {
    d = newDoc({ path: p, table: r.content.trim() ? undefined : false, text: r.content.replace(/\r\n?/g, '\n'), eol: detectEol(r.content), encoding: r.encoding, bom: r.bom, mtime: r.mtime });
    if (mixedEol(r.content)) toast(`${basename(p)} has mixed or old Mac line endings. Recto will save it as ${d.eol === '\r\n' ? 'Windows (CRLF)' : 'Unix (LF)'} throughout.`);
  }
  // Like Sublime: an empty untitled tab gets replaced by the file you open.
  const blank = isBlankUntitled(active) && docs.length ? active : null;
  if (blank) docs.splice(docs.indexOf(blank), 1, d); else docs.push(d);
  if (blank) active = null;
  addRecent(p);
  activate(d, { focus });
  if (line) goToLine(line);
  watchOpenFiles();
  return d;
}

async function openDialog() {
  for (const p of await api.openDialog()) await openPath(p);
}

function addRecent(p) {
  settings.recent = [p, ...settings.recent.filter(x => x.toLowerCase() !== p.toLowerCase())].slice(0, 40);
  api.saveSettings({ recent: settings.recent });
  stampRecent(p);
}
// When you last had it, for the list by day.
function stampRecent(p) {
  const keep = new Set(settings.recent.map(x => x.toLowerCase()));
  settings.recentAt = Object.fromEntries(Object.entries({ ...settings.recentAt, [p.toLowerCase()]: Date.now() }).filter(([k]) => keep.has(k)));
  api.saveSettings({ recentAt: settings.recentAt });
}

// A recent file that's gone would fail every time, so drop it from the list.
function pruneRecent(p) {
  settings.recent = settings.recent.filter(x => x.toLowerCase() !== p.toLowerCase());
  api.saveSettings({ recent: settings.recent });
  renderDays();
}

// Spaces at line ends mean something in these: an empty last column, an unchanged line in a patch, a line break in Markdown.
const trims = (d, p) => settings.trimOnSave && d.lang !== 'markdown' && !/\.(tsv|csv|diff|patch)$/i.test(p || d.title || '');

function trimmed(text) {
  return text.replace(/[ \t]+$/gm, '');
}

async function save(d = active, { as = false, quiet = false, force = false } = {}) {
  if (!d) return false;
  if (d.view) { flash('Recto shows this one but doesn\'t edit it'); return false; }
  let p = d.path;
  if (!p || as) {
    const firstLine = textOf(d).line(1).text.trim().replace(/[\\/:*?"<>|#]/g, '').slice(0, 40);
    const dir = d.near || settings.folder;
    // Always offer a name with an extension and a "Save as type" list, so a plain note saves as a .txt file.
    const suggested = d.path || ((dir ? dir + '\\' : '') + withExtension(d.title || firstLine || 'untitled', d.lang));
    p = await api.saveDialog(suggested, saveFilters(suggested, d.lang));
    if (!p) return false;
    force = true; // the save box already asked about replacing a file
  }
  // Saving over a file that's open in another tab: that tab would be left showing the old text.
  const other = docs.find(x => x !== d && samePath(x.path, p));
  if (other && isDirty(other)) { toast(`${basename(p)} is already open with unsaved changes. Save or close that one first.`); return false; }
  if (trims(d, p) && d === active) {
    // Trim trailing spaces, but leave the line the cursor sits on alone so typing isn't disturbed.
    const cur = view.state.doc.lineAt(view.state.selection.main.head).number;
    const changes = [];
    for (let n = 1; n <= view.state.doc.lines; n++) {
      if (n === cur) continue;
      const line = view.state.doc.line(n);
      const m = /[ \t]+$/.exec(line.text);
      if (m) changes.push({ from: line.from + m.index, to: line.to });
    }
    if (changes.length) view.dispatch({ changes });
  }
  // Keep hold of exactly what's being saved. You may type more before the disk answers.
  const doc = textOf(d);
  const r = await api.writeFile(p, doc.sliceString(0, undefined, d.eol), d.encoding, d.bom, force ? 0 : d.mtime, samePath(p, d.path) ? d.picked : undefined);
  if (r.conflict) return settleConflict(d, { quiet });
  if (!r.ok) { toast(`Couldn't save ${basename(p)}: ${r.error}`); return false; }
  if (r.encoding !== d.encoding) toast(`Some characters don't fit ${ENCODINGS[d.encoding]}, so ${docName(d)} was saved as UTF-8.`);
  d.encoding = r.encoding;
  d.bom = r.bom;
  d.picked = r.encoding === 'utf8' ? undefined : r.encoding; // so the next read doesn't have to guess
  const renamed = p !== d.path;
  d.path = p;
  d.mtime = r.mtime;
  d.saved = doc;
  if (textOf(d) === doc) { const effects = clearFresh.of(null); if (d === active) view.dispatch({ effects }); else d.state = d.state.update({ effects }).state; }
  d.changedOnDisk = false;
  d.missing = false;
  if (other && docs.includes(other)) docs.splice(docs.indexOf(other), 1);
  if (renamed) {
    d.view = undefined;
    const lang = languageFor(p, stateOf(d).doc.sliceString(0, 200));
    if (lang !== d.lang) setLanguage(lang, d);
    addRecent(p);
    watchOpenFiles();
  }
  renderTabs();
  renderStatus();
  scheduleSession();
  if (toastAbout === d) $('#toast').hidden = true;
  flash('Saved');
  return true;
}

const sameAsSaved = (d, content) => content !== undefined && Text.of(content.split(/\r\n?|\n/)).eq(d.saved);

// The file changed on disk since Recto last read it, and you're about to save over that.
async function settleConflict(d, { quiet }) {
  const r = await api.readFile(d.path, { asText: true, encoding: d.picked });
  // Only the time moved on (a sync or a virus scan touched it). The words are the ones we know, so carry on.
  if (sameAsSaved(d, r.content)) return save(d, { quiet, force: true });
  const known = d.changedOnDisk;
  d.changedOnDisk = true;
  renderTabs();
  renderStatus();
  if (quiet) { if (!known) toast(changedNote(d)); return false; }
  const a = await ask('Save over *?', docName(d), 'Another program changed this file after you opened it. Saving replaces its version with yours.', 'Save over it', 'Compare first');
  if (a === 1) { if (d !== active) activate(d); compareSaved(d); }
  return a === 0 ? save(d, { force: true }) : false;
}
const changedNote = d => `${docName(d)} changed outside Recto. Your edits are kept. Click "Changed on disk" at the bottom to load the new version.`;

async function saveAll() {
  for (const d of docs) if (isDirty(d) && d.path) await save(d);
}

async function reloadFromDisk(d, { force = false, exact = false } = {}) {
  if (!d.path) return;
  const r = await api.readFile(d.path, { asText: !d.view, encoding: d.picked, exact });
  if (r.missing) {
    if (!d.missing) {
      d.missing = true;
      renderTabs();
      renderStatus();
      toast(`${docName(d)} was deleted outside Recto. Saving will put it back.`, d);
    }
    return;
  }
  if (r.error) return;
  if (d.missing) { d.missing = false; renderTabs(); renderStatus(); } // it's back
  if (r.mtime === d.mtime && !force) return;
  if (d.view) { d.mtime = r.mtime; if (d === active) renderViewer(); return; }
  if (r.content === undefined) return;
  if (isEdited(d) && !force) {
    if (sameAsSaved(d, r.content)) { // only its time moved, or it was changed and put back
      d.mtime = r.mtime;
      if (d.changedOnDisk) { d.changedOnDisk = false; renderTabs(); renderStatus(); }
      return;
    }
    d.changedOnDisk = true;
    renderTabs();
    renderStatus();
    toast(changedNote(d), d);
    return;
  }
  const text = r.content.replace(/\r\n?/g, '\n');
  const cur = textOf(d);
  // Change only what's different, so the cursor and the scroll stay put. It's still one step, so Ctrl+Z can bring your version back.
  const tr = stateOf(d).update({ changes: editsBetween(cur.toString(), text), effects: clearFresh.of(null), annotations: isolateHistory.of('full') });
  if (d === active) view.dispatch(tr); else d.state = tr.state;
  d.saved = textOf(d);
  d.mtime = r.mtime;
  d.eol = detectEol(r.content);
  d.encoding = r.encoding;
  d.bom = r.bom;
  d.changedOnDisk = false;
  d.missing = false;
  renderTabs();
  renderStatus();
  if (d === active) renderViewer();
  if (d === splitDoc) renderSplit();
}

// "Reload from disk", asked for by hand.
async function takeFromDisk(d = active) {
  if (!d?.path) return;
  if (isEdited(d) && (await ask('Reload *?', docName(d), 'The version on disk replaces your unsaved changes. Ctrl+Z brings them back.', 'Reload', 'Keep mine', true)) !== 0) return;
  await reloadFromDisk(d, { force: true });
}

function editsBetween(a, b) {
  const one = smallestEdit(a, b);
  const was = a.slice(one.from, one.to);
  if (was.length + one.insert.length > 2e5) return one; // a big rewrite: finding each small change isn't worth the wait
  return diff(was, one.insert, { scanLimit: 500 }).map(c => ({ from: one.from + c.fromA, to: one.from + c.toA, insert: one.insert.slice(c.fromB, c.toB) }));
}

function watchOpenFiles() {
  api.watch(docs.filter(d => d.path).map(d => d.path));
}

api.onFileChanged(p => { for (const d of docs.filter(x => samePath(x.path, p))) reloadFromDisk(d); });
// Files handed over while the last session is still loading wait their turn.
let restored = false;
let waiting = [];
api.onOpenFiles(async paths => {
  if (!restored) { waiting.push(...paths); return; }
  for (const p of paths) await openPath(p);
});
// Quick notes (Ctrl+Alt+N, from anywhere) come in as tabs. Main keeps its copy until they're in the session on disk.
const noteIds = new Set(); // a note offered twice is still one tab
let untold = [];
api.onQuickNotes((notes, front, lost) => {
  if (lost) lostNote(lost, 'your last quick note');
  let last = null;
  for (const n of notes) {
    if (noteIds.has(n.id)) continue;
    noteIds.add(n.id);
    docs.push(last = Object.assign(newDoc({ text: n.text.replace(/\r\n?/g, '\n') }), { note: n.id }));
  }
  untold = notes.map(n => n.id);
  if (front) {
    document.querySelectorAll('dialog[open]:not(#setup)').forEach(d => d.close()); // closing setup would mark first run done
    closePalette();
    closeMenu();
  }
  if (last && (front || !active)) activate(last);
  else if (last) { renderTabs(); flash(notes.length > 1 ? 'Your quick notes are in the list of open files' : 'Your quick note is open here now'); }
  saveSession();
});

// Drag files or a folder onto the window.
window.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', async e => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  for (const f of e.dataTransfer.files) await openPath(api.pathForFile(f));
});

// ---------- session (hot exit) ----------
let sessionTimer = 0;
function scheduleSession() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(saveSession, 600);
}

let awayTabs = []; // tabs whose drive isn't connected: kept in the session so they come back when it is

function sessionData() {
  if (active) { active.state = view.state; active.scroll = view.scrollDOM.scrollTop; }
  return {
    active: docs.indexOf(active),
    split: docs.indexOf(splitDoc),
    away: awayTabs,
    closed: closedStack.slice(-20),
    docs: docs.map(d => {
      const st = stateOf(d);
      const dirty = isDirty(d);
      return {
        path: d.path, title: d.title, lang: d.lang, wrap: d.wrap, eol: d.eol, encoding: d.encoding, bom: d.bom, mtime: d.mtime,
        view: d.view, table: d.table, source: d.source, sourceTime: d.sourceTime, near: d.near, pinned: d.pinned, picked: d.picked, note: d.note,
        text: dirty || !d.path ? st.doc.toString() : undefined,
        saved: dirty && d.path ? d.saved.toString() : undefined,
        anchor: st.selection.main.anchor, head: st.selection.main.head, scroll: d.scroll,
      };
    }),
  };
}

const lostNote = (copy, what = 'your files from last time') => toast(`Recto couldn't read ${what}, so it kept a copy: ${copy}`);
let sessionTrouble = false;
function saveSession() {
  clearTimeout(sessionTimer);
  if (!restored) return true; // a half-loaded list of tabs must never replace the real one
  const ok = api.saveSessionSync(sessionData());
  if (!ok && !sessionTrouble) toast("Recto can't keep your unsaved notes right now. Is the disk full? Save your work to be safe.");
  sessionTrouble = !ok;
  if (typeof ok === 'string') lostNote(ok);
  if (ok && untold.length) api.quickTaken(untold.splice(0));
  return !!ok;
}

let closeAnyway = false;
window.addEventListener('beforeunload', e => {
  if (saveSession() || closeAnyway || !docs.some(isDirty)) return;
  e.preventDefault(); // stay open: this window has the only copy
  if (unsavedEl.open) return;
  ask('Close * anyway?', 'Recto', "Recto can't keep your unsaved notes right now. The disk may be full. Save them first, or they'll be lost.", 'Keep it open', 'Close it', true)
    .then(r => { if (r === 1) { closeAnyway = true; window.close(); } });
});

async function restoreSession(session) {
  if (!session?.docs) return;
  const gone = [], away = [];
  let front = null, beside = null;
  const all = [...session.docs, ...(session.away || [])];
  for (const [i, s] of all.entries()) {
    let d = null;
    try {
      d = await restoreTab(s, gone, away);
    } catch {
      if (s.text) d = newDoc({ text: s.text, title: s.path ? basename(s.path) : s.title }); // never lose the words over a tab that won't load
    }
    if (!d) continue;
    docs.push(d);
    if (i === session.active) front = d;
    if (i === session.split) beside = d;
  }
  awayTabs = away;
  keepPinnedFirst();
  closedStack = session.closed || [];
  splitDoc = beside;
  activate(front || docs[0] || null);
  watchOpenFiles();
  const list = names => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));
  if (away.length) toast(`Not opened, because the drive isn't connected: ${list(away.map(s => basename(s.path)))}. They'll be back when it is.`);
  else if (gone.length) toast(`No longer there: ${list(gone.map(basename))}.`);
  const changed = docs.filter(d => d.changedOnDisk);
  if (changed.length) toast(changed.length === 1 ? changedNote(changed[0]) : `Changed outside Recto while it was closed: ${list(changed.map(docName))}. Your edits are kept.`);
}

// One tab from the last session, or null when there's nothing to bring back.
async function restoreTab(s, gone, away) {
  let { text, saved, mtime, eol, encoding, bom } = s;
  // A blank start keeps only work that isn't saved anywhere else.
  if (settings.startBlank && (text === undefined || (!s.path && !text))) return null;
  let missing = false, changed = false;
  if (s.path) {
    const r = await api.readFile(s.path, { asText: !s.view, encoding: s.picked });
    if (r.error && text === undefined) { if (r.missing) gone.push(s.path); else away.push(s); return null; }
    if (s.view) {
      if (!r.view) return null;
      return Object.assign(newDoc({ path: s.path, lang: 'text', mtime: r.mtime }), { view: r.view, url: r.url, pinned: s.pinned });
    }
    missing = !!r.missing;
    if (!r.error) {
      const disk = r.content.replace(/\r\n?/g, '\n');
      // Another program changed the file while Recto was closed, and there are unsaved edits here too.
      changed = text !== undefined && r.mtime !== s.mtime && disk !== saved && disk !== text;
      // Nothing unsaved: take the file as it is now, its encoding and line endings included.
      if (text === undefined) { text = disk; eol = detectEol(r.content); encoding = r.encoding; bom = r.bom; }
      // Only keep the stored "saved" copy if the file hasn't changed since.
      // With a real clash the old copy and time stay too, so saving still notices.
      if (!changed) { saved = r.mtime === s.mtime && saved !== undefined ? saved : disk; mtime = r.mtime; }
    }
  }
  const len = (text || '').length;
  const selection = EditorSelection.single(Math.min(s.anchor || 0, len), Math.min(s.head || 0, len));
  if (s.note) noteIds.add(s.note);
  const d = newDoc({ path: s.path, title: s.title, text: text || '', saved, lang: s.lang, wrap: s.wrap, eol, encoding, bom, mtime, selection });
  d.scroll = s.scroll || 0;
  return Object.assign(d, { table: s.table, source: s.source, sourceTime: s.sourceTime, near: s.near, pinned: s.pinned, picked: s.picked, note: s.note, missing, changedOnDisk: changed });
}

// ---------- status bar ----------
function renderStatus() {
  statusEl.textContent = '';
  renderTools();
  const about = document.createElement('div'), form = document.createElement('div');
  statusEl.append(about, form);
  const add = (text, { title, onClick, cls, to = form } = {}) => {
    const b = document.createElement(onClick ? 'button' : 'span');
    b.textContent = text;
    if (cls) b.className = cls;
    if (title) b.title = title;
    if (onClick) b.addEventListener('click', onClick);
    to.append(b);
    return b;
  };
  if (!active) { add('Nothing open', { to: about }); add(`Recto ${version}`); return; }
  const st = view.state;
  if (active.view) { add(active.view === 'pdf' ? 'PDF' : 'Picture', { to: about }); return; }
  add(!active.path ? 'Not saved yet' : isDirty(active) ? 'Unsaved changes' : `Saved ${agoLabel(active.mtime)}`, { to: about, title: 'Save (Ctrl+S)', cls: 'state', onClick: () => save() });
  if (active.missing) add('Deleted on disk', { to: about, cls: 'warn', title: 'Saving will put the file back' });
  if (active.changedOnDisk) add('Changed on disk', { to: about, cls: 'warn', onClick: () => takeFromDisk(), title: 'Reload from disk' });
  if (isCsv(active) && !active.compare) add(showsViewer(active) ? 'View as text' : 'View as table', { onClick: toggleTable, title: 'Switch between the table and the raw text' });
  if (viewerEl.className === 'viewer-table') { add(viewerEl.dataset.size || '', { to: about }); return; } // no cursor or words to report on in a table
  const sel = st.selection;
  const head = sel.main.head;
  const line = st.doc.lineAt(head);
  if (PROSE.has(active.lang) && st.doc.length < 5e6) {
    const c = counts(active);
    if (!previews(active)) add(`${c.words.toLocaleString()} ${c.words === 1 ? 'word' : 'words'}`, { to: about }); // the page has it at its foot
    add(`${c.chars.toLocaleString()} characters`, { to: about, cls: 'spare' });
  } else add(`${st.doc.lines.toLocaleString()} ${st.doc.lines === 1 ? 'line' : 'lines'}`, { to: about, cls: 'spare' });
  if (sel.ranges.length > 1) add(`${sel.ranges.length} cursors`);
  else if (!sel.main.empty) {
    const n = sel.main.to - sel.main.from;
    const lines = st.doc.lineAt(sel.main.to).number - st.doc.lineAt(sel.main.from).number + 1;
    add(lines > 1 ? `${lines} lines, ${n} characters selected` : `${n} selected`);
  }
  add(`Line ${line.number}, column ${head - line.from + 1}`, { onClick: () => openGoTo(':'), title: 'Go to line (Ctrl+G)' });
  // The page layout always wraps, so the button only means something in the others.
  if (settings.layout !== 'page') add(active.wrap ? 'Wrap' : 'No wrap', { onClick: toggleWrap, title: 'Word wrap (Alt+Z)', cls: 'spare' });
  add(active.indent.tabs ? `Tabs ${active.indent.size}` : `Indent ${active.indent.size}`, { onClick: pickIndent, title: 'Change indent', cls: 'spare' });
  const enc = encodingLabel(active);
  if (enc !== 'UTF-8') add(enc, { onClick: pickEncoding, title: 'Change encoding' });
  add(active.eol === '\r\n' ? 'CRLF' : 'LF', { onClick: () => setEol(active.eol === '\r\n' ? '\n' : '\r\n'), title: 'Switch line endings', cls: enc === 'UTF-8' ? 'spare' : '' });
  add(languageLabel(active.lang), { onClick: pickLanguage, title: 'Change language' });
}
let version = '';

// Counting means reading the whole note, so a long one is counted when you pause, not on every key.
let countTimer = 0;
function counts(d) {
  const doc = textOf(d), has = d.counts;
  if (has?.doc === doc) return has;
  if (has && doc.length > 20000) {
    clearTimeout(countTimer);
    countTimer = setTimeout(() => { recount(d); if (d === active) { renderStatus(); if (previews(d)) renderPreview(); } }, 400);
    return has;
  }
  return recount(d);
}
function recount(d) {
  const doc = textOf(d), body = doc.toString();
  return (d.counts = { doc, words: countWords(body), chars: countChars(body) });
}

let flashTimer = 0;
function flash(text) {
  const f = $('#flash');
  f.textContent = text;
  f.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => f.classList.remove('show'), Math.max(1100, text.length * 50)); // longer notes stay long enough to read
}

let toastTimer = 0;
let toastAbout = null; // the file a message is about, so it goes once that's sorted
function toast(text, about = null) {
  const t = $('#toast');
  toastAbout = about;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, Math.max(5000, text.length * 70));
}
$('#toast').addEventListener('click', e => { e.currentTarget.hidden = true; });

// ---------- language, indent, line endings ----------
function setLanguage(key, d = active) {
  d.lang = key;
  const effects = [language.reconfigure(languageSetup(key)), marks.reconfigure(marksExt(hidesMarks(d))), spelling.reconfigure(spellExt(spells(d)))];
  effects.push(gutters.reconfigure(zen ? [] : gutterExt(d)));
  if (d === active) view.dispatch({ effects }); else d.state = d.state.update({ effects }).state;
  if (d === active) $('#editor').classList.toggle('prose', PROSE.has(key));
  renderStatus();
  layoutPreview();
  scheduleSession();
}

function setIndent(indent) {
  active.indent = indent;
  view.dispatch({ effects: indentation.reconfigure(indentExtension(indent)) });
  renderStatus();
}

// Changing endings or encoding means the file on disk differs, so mark it unsaved.
function markChanged() {
  active.saved = Text.of(['\u0000']);
  renderTabs();
  renderStatus();
  scheduleSession();
}

function setEol(eol) {
  active.eol = eol;
  markChanged();
}

const ENCODINGS = { utf8: 'UTF-8', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', cp1252: 'Windows-1252', sjis: 'Shift-JIS', eucjp: 'EUC-JP' };
const encodingLabel = d => (d.encoding === 'utf8' && d.bom ? 'UTF-8 with BOM' : ENCODINGS[d.encoding || 'utf8']);

// Two different wishes: "these letters are garbled, read the file again" and "save it as something else".
function pickEncoding() {
  const d = active;
  const save = [['UTF-8', 'utf8', false], ['UTF-8 with BOM', 'utf8', true], ['UTF-16 LE', 'utf16le', true], ['Windows-1252', 'cp1252', false], ['Shift-JIS', 'sjis', false], ['EUC-JP', 'eucjp', false]];
  const read = [['Japanese (Shift-JIS)', 'sjis'], ['Japanese (EUC-JP)', 'eucjp'], ['Western (Windows-1252)', 'cp1252'], ['UTF-8', 'utf8'], ['UTF-16 LE', 'utf16le'], ['UTF-16 BE', 'utf16be']];
  const now = label => (label === encodingLabel(d) ? 'current' : '');
  openPalette({
    placeholder: 'Encoding: read the file again, or save it differently',
    source: q => rank([
      ...(d.path ? read.map(([label, encoding]) => ({ label: `Read again as ${label}`, detail: encoding === d.encoding ? 'current' : '', run: () => readAs(d, encoding) })) : []),
      ...save.map(([label, encoding, bom]) => ({ label: `Save as ${label}`, detail: now(label), run: () => { d.encoding = encoding; d.bom = bom; markChanged(); } })),
    ], q),
  });
}

async function readAs(d, encoding) {
  if (isEdited(d)) return flash('Save or undo your changes first, then read it again');
  d.picked = encoding;
  await reloadFromDisk(d, { force: true, exact: true });
}

function pickLanguage() {
  const entries = Object.entries(LANGUAGES);
  openPalette({
    placeholder: 'Set language',
    source: q => rank(entries.map(([key, [label]]) => ({ label, detail: key === active.lang ? 'current' : '', run: () => setLanguage(key) })), q),
  });
}

function pickIndent() {
  const opts = [
    ['Spaces: 2', { tabs: false, size: 2 }], ['Spaces: 4', { tabs: false, size: 4 }],
    ['Tabs (width 4)', { tabs: true, size: 4 }], ['Tabs (width 2)', { tabs: true, size: 2 }],
  ];
  openPalette({
    placeholder: 'Indent with',
    source: q => rank(opts.map(([label, v]) => ({ label, run: () => setIndent(v) })), q),
  });
}

// ---------- palette: files, lines, symbols, commands ----------
function rank(list, q) {
  if (!q.trim()) return list;
  return list
    .map(it => { const m = fuzzy(q, it.label); return m && { ...it, hits: m.hits, score: m.score }; })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
}

function goToLine(n, col = 1) {
  if (!active) return;
  const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
  const pos = Math.min(line.from + col - 1, line.to);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
}

function symbols() {
  if (!active) return [];
  const out = [];
  const md = active.lang === 'markdown';
  const doc = view.state.doc;
  const code = [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|def|fn|func|interface|type|enum|struct|trait|impl|module|namespace)\s+([A-Za-z_$][\w$]*)/,
    /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/,
    /^\s*(?:(?:public|private|protected|static|async)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$/,
    /^\s*([.#]?[A-Za-z][\w-]*(?:[ .#:>][\w-]*)*)\s*\{\s*$/, // CSS rules
  ];
  let fence = '';
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    if (md) {
      const f = /^\s*(```+|~~~+)/.exec(text)?.[1];
      if (f && (!fence || f.startsWith(fence))) fence = fence ? '' : f;
      if (fence || f) continue;
      const m = /^(#{1,6})\s+(.*)/.exec(text);
      if (m) out.push({ name: '  '.repeat(m[1].length - 1) + m[2], line: n });
      continue;
    }
    if (text.length > 500) continue; // squashed code, not a heading worth listing
    for (const re of code) {
      const m = re.exec(text);
      if (m && !/^(if|for|while|switch|catch|return|else)$/.test(m[1])) { out.push({ name: m[1], line: n }); break; }
    }
  }
  return out;
}

function openGoTo(prefix = '', most = 8) {
  if (folderStale) loadFolderFiles().then(refreshPalette);
  const startSel = active && view.state.selection;
  const startScroll = active && view.scrollDOM.scrollTop;
  const startDoc = active;
  const restore = () => {
    // Clicked or moved somewhere else: leave the cursor where they put it.
    if (active && active === startDoc && $('#palette').contains(document.activeElement)) {
      view.dispatch({ selection: startSel });
      view.scrollDOM.scrollTop = startScroll;
      view.focus();
    }
  };
  const peek = (n) => () => {
    if (!active) return;
    const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
    view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
  };
  let wait = 0;
  openPalette({
    placeholder: 'Find a file, or words you wrote',
    value: prefix,
    cancel: () => { clearTimeout(wait); restore(); },
    source: (q, more) => {
      clearTimeout(wait);
      if (!q.trim()) return null; // the files themselves, until you type
      if (q.startsWith('>')) return commandItems(q.slice(1));
      if (q.startsWith(':')) {
        const [n, c] = q.slice(1).split(/[:,]/).map(Number);
        if (!active) return [];
        if (!n) return [{ label: `Type a line number (1–${view.state.doc.lines})`, run: restore }];
        return [{ label: `Go to line ${Math.max(1, Math.min(n, view.state.doc.lines))}${c ? `, column ${c}` : ''}`, run: () => goToLine(n, c || 1), preview: peek(n) }];
      }
      if (q.startsWith('@')) {
        const list = !active ? [] : symbols().map(s => ({ label: s.name, detail: `:${s.line}`, run: () => goToLine(s.line), preview: peek(s.line) }));
        const sq = q.slice(1);
        if (!list.length) return [{ label: 'No symbols in this file', run: restore }];
        return sq ? rank(list, sq) : list;
      }
      const every = fileItems(q), names = every.slice(0, most);
      if (every.length > most) names.push({ label: `${every.length - most} more ${every.length - most === 1 ? 'name' : 'names'}`, group: 'File names', run: () => openGoTo(q, 200) });
      // One letter is in every line, but one 木 is a word.
      if (/^\w$/.test(q.trim()) || /:\d*$/.test(q)) return names;
      // The names show at once. The words follow a short pause in typing, since that means reading files.
      wait = setTimeout(async () => {
        const rows = hits => [...names, ...matchItems(hits, q.trim(), { each: 4 })];
        const hits = await searchNotes(q.trim(), { loose: true, folder: true, early: got => more(Object.assign(rows(got), { pending: true })) });
        if (hits) more(rows(hits));
      }, 140);
      names.pending = true;
      return names;
    },
  });
}

function fileItems(q) {
  // "name:42" opens the file at line 42, like Sublime.
  const [, query, lineStr] = /^(.*?)(?::(\d*))?$/s.exec(q);
  const line = Number(lineStr) || undefined;
  const seen = new Set();
  const list = [];
  const push = (p, state) => {
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const near = settings.folder && key.startsWith(settings.folder.toLowerCase() + '\\') ? dirname(relativeTo(settings.folder, p)) : nearby(p);
    const doc = docs.find(d => samePath(d.path, p));
    list.push({ label: basename(p), full: near + '\\' + basename(p), title: p, near: near === '.' ? '' : near, detail: state || (near === '.' ? '' : near), group: 'File names', preview: () => peek(doc ? { doc, line } : { path: p, line }), run: () => openPath(p, { line }) });
  };
  for (const d of docs) if (d.path) push(d.path, d === active ? 'This file' : 'Open');
  for (const d of docs) if (!d.path) list.push({ label: docName(d), detail: d === active ? 'This file' : 'Open', group: 'File names', preview: () => peek({ doc: d }), run: () => activate(d) });
  for (const p of settings.recent) push(p, '');
  for (const draft of drafts) list.push({ label: draft.title || noteName(draft.text.split('\n', 6)) || 'untitled', detail: 'Closed draft', group: 'File names', preview: () => peek({ draft }), run: () => openDraft(draft) });
  for (const p of folderFiles || []) push(p, '');
  // Two files with one name: say which folder, open or not.
  const count = new Map();
  for (const it of list) if (it.title) count.set(it.label, (count.get(it.label) || 0) + 1);
  for (const it of list) if (count.get(it.label) > 1 && it.near && it.detail !== it.near) it.detail = `${it.near}, ${it.detail}`;
  // A path, copied from Explorer or typed either way round.
  const asPath = query.trim().replace(/^"|"$/g, '').replace(/\//g, '\\').toLowerCase();
  if (asPath.includes('\\')) {
    const there = list.filter(it => it.title?.toLowerCase().includes(asPath)).map(it => ({ ...it, hits: [] }));
    if (there.length || !/^([a-z]:|\\)\\/.test(asPath)) return there;
    const p = query.trim().replace(/^"|"$/g, '').replace(/\//g, '\\');
    return [{ label: basename(p) || p, title: p, detail: 'Open this path', group: 'File names', hits: [], run: () => openPath(p, { line }) }];
  }
  // Words in the name count for most, then in its folder, then letters in order (apjs finds app.js).
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.map(it => {
    const name = it.label.toLowerCase(), all = words.every(w => name.includes(w));
    if (all) return { ...it, score: 1000 - name.indexOf(words[0]) - name.length / 100, hits: words.flatMap(w => Array.from(w, (_, i) => name.indexOf(w) + i)) };
    if (it.full && words.every(w => it.full.toLowerCase().includes(w))) return { ...it, score: 500 - name.length / 100, hits: [] };
    const m = words.length === 1 && words[0].length > 2 && fuzzy(words[0], it.label);
    return m && m.score > 0 ? { ...it, score: Math.min(m.score, 400), hits: m.hits } : null;
  }).filter(Boolean).sort((a, b) => b.score - a.score);
}

// ---------- commands ----------
// By what you'd be trying to do, the same groups the Commands page shows.
const COMMAND_GROUPS = {
  'Files': [
    ['New file', 'Ctrl+N', newFile],
    ['Open file…', 'Ctrl+O', openDialog],
    ['Open folder…', '', chooseFolder],
    ['Open recent folder…', '', openRecentFolder],
    ['Close folder', '', () => setFolder(null)],
    ['Save', 'Ctrl+S', () => save()],
    ['Save as…', 'Ctrl+Shift+S', () => save(active, { as: true })],
    ['Save all', '', saveAll],
    ['Close file', 'Ctrl+W', closeActive],
    ['Close other files', '', () => closeEach(docs.filter(x => x !== active))],
    ['Close all files', '', () => closeEach([...docs])],
    ['Pin or unpin file', '', () => togglePin()],
    ['Reopen closed file', 'Ctrl+Shift+T', reopenClosed],
    ['Closed drafts…', '', openDrafts],
    ['Reload from disk', '', () => takeFromDisk()],
    ['Show in File Explorer', '', () => active?.path && api.reveal(active.path)],
    ['Copy file path', '', () => active?.path && copyPath(active.path)],
  ],
  'Print and export': [
    ['Copy all', '', copyAll],
    ['Print…', '', () => printDoc()],
    ['Export…', 'Ctrl+Shift+E', openExport],
    ['Export as PDF', '', () => exportAs('pdf')],
    ['Export as web page (HTML)', '', () => exportAs('html')],
    ['Export as Word document', '', () => exportAs('docx')],
    ['Export as plain text', '', () => exportAs('txt')],
    ['Convert CSV to JSON', '', () => convert(csvToJson, 'json')],
    ['Convert JSON to CSV', '', () => convert(jsonToCsv, 'csv')],
  ],
  'Find and compare': [
    ['Find a file, or words you wrote…', 'Ctrl+P', () => openGoTo()],
    ['Find in folder…', 'Ctrl+Shift+F', () => openFindInFiles()],
    ['Search my notes…', '', () => openFindInFiles({ notes: true })],
    ['Go to line…', 'Ctrl+G', () => openGoTo(':')],
    ['Go to symbol…', 'Ctrl+R', () => openGoTo('@')],
    ['Find', 'Ctrl+F', () => active && findInTab()],
    ['Find and replace', 'Ctrl+H', () => active && findInTab()],
    ['Compare with saved file', '', () => compareSaved()],
    ['Compare with another file…', '', compareTab],
    ['File history…', '', () => openHistory()],
  ],
  'Edit the text': [
    ['Bold', 'Ctrl+B', () => mdCommand('**', 'Bold')],
    ['Italic', 'Ctrl+I', () => mdCommand('*', 'Italic')],
    ['Set language…', '', () => active && pickLanguage()],
    ['Set indent…', '', () => active && pickIndent()],
    ['Line endings: CRLF (Windows)', '', () => active && setEol('\r\n')],
    ['Line endings: LF (Unix)', '', () => active && setEol('\n')],
    ['Set encoding…', '', () => active && pickEncoding()],
    ['Sort lines', 'F9', () => lines(ls => [...ls].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))],
    ['Sort lines (case sensitive)', '', () => lines(ls => [...ls].sort())],
    ['Sort lines (Z to A)', '', () => lines(ls => [...ls].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))],
    ['Reverse lines', '', () => lines(ls => [...ls].reverse())],
    ['Duplicate line', 'Ctrl+Shift+D', () => canEdit() && copyLineDown(view)],
    ['Remove duplicate lines', '', () => lines(ls => [...new Set(ls)])],
    ['Remove blank lines', '', () => lines(ls => ls.filter(l => l.trim()))],
    ['Shuffle lines', '', () => lines(ls => ls.map(l => [Math.random(), l]).sort((a, b) => a[0] - b[0]).map(x => x[1]))],
    ['Join lines', 'Ctrl+J', joinLines],
    ['UPPERCASE', 'Ctrl+K Ctrl+U', () => text(s => s.toUpperCase())],
    ['lowercase', 'Ctrl+K Ctrl+L', () => text(s => s.toLowerCase())],
    ['Title Case', '', () => text(s => s.toLowerCase().replace(/(^|[\s\-_])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()))],
    ['camelCase', '', () => text(s => words(s).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join(''))],
    ['snake_case', '', () => text(s => words(s).join('_'))],
    ['kebab-case', '', () => text(s => words(s).join('-'))],
    ['Trim spaces at line ends', '', () => wholeOrSelection(trimmed)],
    ['Trim spaces at both ends of lines', '', () => wholeOrSelection(t => t.replace(/^[ \t]+|[ \t]+$/gm, ''))],
    ['Format JSON', '', () => json(2)],
    ['Minify JSON', '', () => json(0)],
    ['Base64 encode', '', () => text(s => btoa(String.fromCharCode(...new TextEncoder().encode(s))))],
    ['Base64 decode', '', () => text(s => new TextDecoder().decode(Uint8Array.from(atob(s.trim()), c => c.charCodeAt(0))))],
    ['URL encode', '', () => text(encodeURIComponent)],
    ['URL decode', '', () => text(decodeURIComponent)],
    ['Insert date', '', () => insert(new Date().toLocaleDateString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric' }))],
    ['Insert date and time', '', () => insert(new Date().toLocaleString('en-NZ', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }))],
    ['Insert UUID', '', () => insert(crypto.randomUUID())],
  ],
  'How it looks': [
    ['Show or hide the left page', 'Ctrl+K B', toggleLeft],
    ['Toggle preview', 'Ctrl+Shift+M', togglePreview],
    ['Split view: show a file beside this one…', '', splitPicker],
    ['Close split view', '', () => setSplit(null)],
    ['Toggle focus mode', 'F11', toggleZen],
    ['Layout: classic', '', () => setLayout('classic')],
    ['Layout: page', '', () => setLayout('page')],
    ['Choose theme…', '', openThemes],
    ['Theme: light', '', () => pickTheme(settings.tone, 'light')],
    ['Theme: dark', '', () => pickTheme(settings.tone, 'dark')],
    ['Theme: follow Windows', '', () => pickTheme(settings.tone, 'system')],
    ['Font: choose the reading font…', '', () => pickFont('font')],
    ['Font: choose the code font…', '', () => pickFont('codeFont')],
    ['Reading font: serif', '', () => setSetting('font', 'serif')],
    ['Reading font: sans', '', () => setSetting('font', 'sans')],
    ['Reading font: mono', '', () => setSetting('font', 'mono')],
    ['Zoom in', 'Ctrl+=', () => zoom(1)],
    ['Zoom out', 'Ctrl+-', () => zoom(-1)],
    ['Reset zoom', 'Ctrl+0', () => zoom(0)],
    ['Toggle word wrap', 'Alt+Z', toggleWrap],
    ['Toggle line numbers', '', toggleLineNums],
  ],
  'Settings and help': [
    ['Settings…', 'Ctrl+,', openPrefs],
    ['Keyboard shortcuts', 'F1', showShortcuts],
    ['Check for updates', '', checkForUpdates],
    ['Run setup again…', '', openSetup],
  ],
};
const COMMANDS = Object.values(COMMAND_GROUPS).flat();

const commandItem = ([label, key, run]) => ({
  label, key,
  run: () => {
    settings.usedCommands = [label, ...settings.usedCommands.filter(l => l !== label)].slice(0, 5);
    api.saveSettings({ usedCommands: settings.usedCommands });
    run();
  },
});
function commandItems(q) {
  const list = COMMANDS.map(commandItem);
  // Every on/off setting is a command too, under the same name it has in Settings.
  for (const [, rows] of PREFS) for (const [key, label] of rows) list.push({ label, detail: settings[key] ? 'on' : 'off', run: async () => { await togglePref(key); flash(`${label}: ${settings[key] ? 'on' : 'off'}`); } });
  return rank(list, q.trim());
}

// Nothing typed: the few you used last, then the groups. Typing looks through all of them.
function openCommands(group = null) {
  openPalette({
    kind: 'commands', placeholder: 'Type to find a command', back: group && (() => openCommands()),
    source: q => {
      if (q.trim()) return commandItems(q);
      if (group) return COMMAND_GROUPS[group].map(c => ({ ...commandItem(c), group }));
      const lately = settings.usedCommands.map(l => COMMANDS.find(c => c[0] === l)).filter(Boolean);
      return [
        ...lately.map(c => ({ ...commandItem(c), group: 'Recently used' })),
        ...Object.entries(COMMAND_GROUPS).map(([g, l]) => ({ label: g, detail: String(l.length), group: 'All commands', run: () => openCommands(g) })),
      ];
    },
  });
}

async function reopenClosed() {
  const last = closedStack.pop();
  if (!last) return flash('No closed files to bring back');
  const path = typeof last === 'string' ? last : last.path; // older versions kept only the path
  if (path) {
    const open = docs.some(x => samePath(x.path, path)), d = await openPath(path);
    if (d && !open) putCursor(d, last);
    return;
  }
  const draft = (await api.listDrafts()).find(x => x.id === last.draft);
  if (draft) openDraft(draft, last); else reopenClosed(); // cleared or over 30 days old: try the one before
}

// Back to where the cursor was when the tab closed. The file may be shorter by now.
function putCursor(d, { anchor, head }) {
  if (d !== active || d.view || anchor == null) return;
  const end = view.state.doc.length;
  view.dispatch({ selection: { anchor: Math.min(anchor, end), head: Math.min(head, end) } });
  // After activate() has put the scroll back.
  requestAnimationFrame(() => { if (d === active) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' }) }); });
}

function openDraft(draft, spot = closedStack.find(c => c.draft === draft.id)) {
  const d = newDoc({ text: draft.text, title: draft.title, lang: draft.lang });
  docs.push(d);
  drafts = drafts.filter(x => x.id !== draft.id);
  activate(d);
  if (spot) putCursor(d, spot);
  api.dropDraft(draft.id);
  closedStack = closedStack.filter(c => c.draft !== draft.id);
}

async function openDrafts() {
  const list = await api.listDrafts();
  if (!list.length) return flash('No closed drafts. Notes you close without saving are kept here for 30 days');
  openPalette({
    placeholder: 'Closed drafts, kept for 30 days',
    source: q => rank(list.map(x => ({ label: x.title || noteName(x.text.split('\n', 6)) || 'untitled', detail: whenLabel(x.time), preview: () => peek({ draft: x }), run: () => openDraft(x) })), q),
  });
}

// ---------- text transforms ----------
function words(s) {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// Commands that change the text only run where you can see it. Behind a table, a picture or a comparison they'd do it unseen.
function canEdit() {
  if (!active) return false;
  if (!showsViewer(active)) return true;
  flash(active.view ? "There's no text to change here" : active.compare ? 'Close the comparison first' : 'Click "View as text" first');
  return false;
}

// Apply fn to each selection, or to the word under each cursor.
function text(fn) {
  if (!canEdit()) return;
  const st = view.state;
  try {
    view.dispatch(st.changeByRange(r => {
      const range = r.empty ? st.wordAt(r.head) || r : r;
      const out = fn(st.sliceDoc(range.from, range.to));
      const end = range.from + out.length;
      // A word you only had the cursor in isn't left selected, or the next key would wipe it.
      const after = r.empty ? EditorSelection.cursor(r.head === range.to ? end : Math.min(r.head, end)) : EditorSelection.range(range.from, end);
      return { changes: { from: range.from, to: range.to, insert: out }, range: after };
    }));
  } catch (err) {
    toast(`That didn't work: ${err.message}`);
  }
}

// Shift+Down leaves the cursor at the start of the next line, which isn't one you picked.
function lastLine(doc, r) {
  const line = doc.lineAt(r.to);
  return line.from === r.to && line.number > doc.lineAt(r.from).number ? doc.line(line.number - 1) : line;
}

function wholeOrSelection(fn) {
  if (!canEdit()) return;
  const st = view.state;
  const r = st.selection.main;
  const [from, to] = r.empty ? [0, st.doc.length] : [st.doc.lineAt(r.from).from, lastLine(st.doc, r).to];
  try {
    const out = fn(st.sliceDoc(from, to));
    view.dispatch({ changes: { from, to, insert: out } });
  } catch (err) {
    toast(`That didn't work: ${err.message}`);
  }
}

// Works on whole lines. The empty line after the last line break isn't one of them.
function lines(fn) {
  wholeOrSelection(s => (s.endsWith('\n') ? fn(s.slice(0, -1).split('\n')).join('\n') + '\n' : fn(s.split('\n')).join('\n')));
}

function json(indent) {
  if (!canEdit()) return;
  wholeOrSelection(s => formatJson(s, indent));
  if (indent && active?.lang === 'text') setLanguage('json');
}

function insert(s) {
  if (!canEdit()) return;
  view.dispatch(view.state.replaceSelection(s));
  view.focus();
}

function joinLines() {
  if (!canEdit()) return;
  const st = view.state;
  view.dispatch(st.changeByRange(r => {
    const first = st.doc.lineAt(r.from);
    const last = st.doc.lineAt(r.to);
    const end = last.number === first.number ? Math.min(first.number + 1, st.doc.lines) : last.number;
    if (end === first.number) return { range: r };
    const changes = [];
    for (let n = first.number; n < end; n++) {
      const a = st.doc.line(n), b = st.doc.line(n + 1);
      const lead = /^\s*/.exec(b.text)[0].length;
      const from = a.to - (/\s*$/.exec(a.text)[0].length), to = b.from + lead, prev = changes.at(-1);
      if (prev && from <= prev.to) prev.to = to; // a blank line in between: one gap, one space
      else changes.push({ from, to, insert: ' ' });
    }
    return { changes, range: r.map(st.changes(changes)) };
  }));
}

// ---------- settings, theme, zoom ----------
function setSetting(key, value) {
  settings[key] = value;
  api.saveSettings({ [key]: value });
  applySettings();
}

function isDark() {
  if (isColour(settings.paper)) return isDarkPaper(settings.paper);
  return settings.theme === 'dark' || (settings.theme === 'system' && systemDark);
}

const codeStack = f => (f ? `"${f}", var(--font-mono)` : 'var(--font-mono)');

// A font is installed if naming it changes how text measures, against two different fallbacks.
const measure = document.createElement('canvas').getContext('2d');
function hasFont(name) {
  const width = stack => { measure.font = `72px ${stack}`; return measure.measureText('mmmmmmmmmmlli 日本語').width; };
  return ['monospace', 'serif', 'sans-serif'].some(fb => width(`"${name}", ${fb}`) !== width(fb));
}

const READ_FONTS = ['Sitka Text', 'Georgia', 'Cambria', 'Constantia', 'Palatino Linotype', 'Book Antiqua', 'Segoe UI', 'Calibri', 'Candara', 'Corbel', 'Arial', 'Verdana', 'Trebuchet MS', 'Tahoma', 'Yu Mincho', 'Yu Gothic', 'Meiryo'];
const CODE_FONTS = ['IBM Plex Mono', 'Cascadia Mono', 'Cascadia Code', 'JetBrains Mono', 'Fira Code', 'Source Code Pro', 'Consolas', 'Lucida Console', 'Courier New', 'Inconsolata', 'Hack', 'Roboto Mono'];

// Pick a font with the palette. It previews as you move through the list, and Esc puts the old one back.
function pickFont(key) {
  const code = key === 'codeFont';
  const stack = code ? codeStack : readStack;
  const prop = code ? '--font-code' : '--font-read';
  const show = f => document.documentElement.style.setProperty(prop, stack(f));
  const keep = settings[key];
  const installed = (code ? CODE_FONTS : READ_FONTS).filter(hasFont);
  openPalette({
    placeholder: code ? 'Font for code' : 'Font for notes and writing',
    cancel: () => show(keep),
    source: q => {
      const names = installed.filter(n => n.toLowerCase().includes(q.trim().toLowerCase()));
      const typed = q.trim();
      if (typed && !installed.some(n => n.toLowerCase() === typed.toLowerCase()) && hasFont(typed)) names.unshift(typed);
      const row = (label, value) => ({
        label, current: keep === value, detail: keep === value ? 'current' : '', font: value ? stack(value) : undefined,
        preview: () => show(value), run: () => { setSetting(key, value); if (resting === 'settings') renderPrefs(); },
      });
      const list = names.map(n => row(n, n));
      if (!typed) list.unshift(row(code ? 'Recto default' : 'Serif (built in)', code ? '' : 'serif'));
      if (!list.length) return [{ label: `"${typed}" isn't installed on this computer`, run: () => show(keep) }];
      return list;
    },
  });
}

function applySettings() {
  const dark = isDark();
  const root = document.documentElement;
  zen = settings.layout === 'focus';
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.tone = settings.tone;
  ownColours(root, settings);
  root.style.setProperty('--font-read', readStack(settings.font));
  root.style.setProperty('--font-code', codeStack(settings.codeFont));
  document.body.classList.toggle('layout-page', settings.layout === 'page');
  const css = getComputedStyle(root);
  api.setTheme({ dark, bg: css.getPropertyValue('--page').trim(), fg: css.getPropertyValue('--text-3').trim() });
  document.documentElement.style.setProperty('--font-size', settings.fontSize + 'px');
  document.body.classList.toggle('measure', settings.measure);
  document.body.classList.toggle('zen', zen);
  if (active) view.dispatch({ effects: docEffects(active) });
  inkNow = null; // the little pages are pictures, so a new colour means drawing them again
  tabsKey = daysKey = '';
  renderTabs();
  renderWhich();
  layoutPreview();
  layoutLeft();
  renderTools();
  view.requestMeasure();
}

function zoom(dir) {
  const size = dir === 0 ? 17 : Math.max(9, Math.min(32, settings.fontSize + dir));
  setSetting('fontSize', size);
  flash(`${size} px`);
}

function setLayout(layout) {
  if (layout === 'focus' && settings.layout !== 'focus') settings.prevLayout = settings.layout;
  api.saveSettings({ prevLayout: settings.prevLayout });
  setSetting('layout', layout);
  flash(layout === 'focus' ? 'Focus mode. Esc to leave' : `${layout[0].toUpperCase() + layout.slice(1)} layout`);
}

function toggleZen() {
  setLayout(zen ? settings.prevLayout || 'classic' : 'focus');
}

function toggleLineNums() {
  const key = active && PROSE.has(active.lang) ? 'proseLineNums' : 'lineNums';
  setSetting(key, !settings[key]);
  flash(settings[key] ? 'Line numbers on' : 'Line numbers off');
}

// ---------- viewer: images, PDFs, CSV tables ----------
const viewerEl = $('#viewer');
// file:///C:/My%20Notes/a.png, each folder name encoded, the drive letter left alone.
// \\server\share\a.png becomes file://server/share/a.png.
const fileUrl = p => {
  const parts = p.replace(/\\/g, '/').split('/');
  return p.startsWith('\\\\') ? 'file:' + parts.map(encodeURIComponent).join('/') : 'file:///' + parts.map((s, i) => (i ? encodeURIComponent(s) : s)).join('/');
};
const isCsv = d => !!d && /\.(csv|tsv)$/i.test(d.path || d.title || '');
const sepFor = d => (/\.tsv$/i.test(d.path || d.title || '') ? '\t' : ',');
const showsViewer = d => !!d && (!!d.compare || !!d.view || (isCsv(d) && d.table !== false));
let merge = null; // the compare view on screen, if any

function renderViewer() {
  const d = active;
  const on = showsViewer(d);
  viewerEl.hidden = !on;
  $('#editor').hidden = !d || on;
  $('#editor').classList.toggle('prose', !!d && PROSE.has(d.lang));
  $('#editor').classList.toggle('filed', !!d?.path);
  delete viewerEl.dataset.size;
  merge?.destroy();
  merge = null;
  viewerEl.textContent = '';
  viewerEl.className = on ? 'viewer-' + (d.compare ? 'compare' : d.view || 'table') : '';
  if (!on) return;
  if (searchPanelOpen(view.state)) closeSearchPanel(view); // never leave Replace all working on words you can't see
  if (d.compare) return renderCompare(d);
  if (d.view === 'image') {
    const img = new Image();
    img.src = fileUrl(d.path) + '?v=' + d.mtime;
    img.alt = docName(d);
    img.addEventListener('error', () => img.replaceWith(Object.assign(document.createElement('p'), { className: 'none', textContent: "Recto can't show this picture. The file may be damaged." })));
    viewerEl.append(img);
  } else if (d.view === 'pdf') {
    const f = document.createElement('iframe');
    f.src = d.url; // from the main process, so it is always a file: address
    f.title = docName(d);
    viewerEl.append(f);
  } else {
    viewerEl.append(csvTable(textOf(d).toString(), sepFor(d)));
  }
}

// ---------- compare ----------
// d.compare = { label, text, restorable }: the other text on the left, this tab on the right.
function renderCompare(d) {
  const bar = document.createElement('div');
  bar.className = 'compare-bar';
  const label = document.createElement('span');
  label.textContent = d.compare.label;
  bar.append(label);
  const button = (text, run) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.addEventListener('click', run);
    bar.append(b);
  };
  if (d.compare.restorable) button('Restore this version', restoreCompare);
  button('Close', closeCompare);
  const body = document.createElement('div');
  body.className = 'compare-body';
  viewerEl.append(bar, body);
  const ext = referenceExtensions({ lang: d.lang, wrap: d.wrap || settings.layout === 'page' });
  merge = new MergeView({
    a: { doc: d.compare.text, extensions: ext },
    b: { doc: textOf(d).toString(), extensions: ext },
    parent: body,
    collapseUnchanged: { margin: 3, minSize: 6 },
  });
}

function compareWith(d, compare) {
  if (!d || d.view) return;
  d.compare = compare;
  if (d === active) { renderViewer(); renderSplit(); }
}

function closeCompare() {
  if (!active?.compare) return;
  active.compare = null;
  renderViewer();
  renderSplit();
  view.focus();
}

// Puts the other text into this tab as one undo step. Never saves.
function restoreCompare() {
  if (!active?.compare?.restorable) return;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: active.compare.text },
    annotations: isolateHistory.of('full'),
  });
  closeCompare();
}

async function compareSaved(d = active) {
  if (!d || d.view) return;
  if (!d.path) return flash('Save the file first to compare it');
  const r = await api.readFile(d.path, { asText: true, encoding: d.picked });
  const text = r.content?.replace(/\r\n?/g, '\n');
  if (text == null) return flash(`Couldn't read ${docName(d)} from disk`);
  compareWith(d, { label: 'Saved file ↔ This file', text, restorable: true });
}

function compareTab() {
  if (!active || active.view) return;
  const d = active, others = docs.filter(o => o !== d && !o.view);
  if (!others.length) return flash('Open another file to compare with');
  openPalette({
    placeholder: 'Compare with file',
    source: q => rank(others.map(o => ({
      label: docName(o), detail: o.path ? dirname(o.path) : '',
      run: () => compareWith(d, { label: `${docName(o)} ↔ ${docName(d)}`, text: textOf(o).toString(), restorable: false }),
    })), q),
  });
}

async function openHistory(d = active) {
  if (!d || d.view) return;
  if (!d.path) return flash('Save the file first to see its history');
  const list = await api.historyList(d.path);
  // The newest copy is usually the file as it stands, and comparing that shows nothing.
  try { if (list.length && (await api.historyRead(d.path, list[0].file)).replace(/\r\n?/g, '\n') === textOf(d).toString()) list.shift(); } catch {}
  if (!list.length) return flash('No earlier versions yet');
  openPalette({
    placeholder: `History of ${docName(d)}`,
    source: q => rank(list.map(v => ({
      label: `${whenLabel(v.time)} · ${sizeLabel(v.bytes)}`,
      run: async () => {
        try {
          const text = await api.historyRead(d.path, v.file);
          compareWith(d, { label: `${whenLabel(v.time)} ↔ This file`, text, restorable: true });
        } catch { flash("Couldn't read that version"); }
      },
    })), q),
  });
}

// Limit: shows the first 2000 rows; a virtual list if people open huge spreadsheets.
const TABLE_ROWS = 2000;
function csvTable(text, sep) {
  const rows = parseCsv(text, sep);
  const table = document.createElement('table');
  const width = Math.max(0, ...rows.slice(0, TABLE_ROWS).map(r => r.length));
  const many = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  viewerEl.dataset.size = `${many(Math.max(0, rows.length - 1), 'row')}, ${many(width, 'column')}`;
  // A column of numbers lines up on the right, so the digits do too.
  const numeric = Array.from({ length: width }, (_, i) => {
    const cells = rows.slice(1, 200).map(r => r[i]?.trim()).filter(Boolean);
    return cells.length > 0 && cells.every(c => /^[-+(]?[$€£¥]?[\d.,\s]+%?\)?$/.test(c) && /\d/.test(c));
  });
  rows.slice(0, TABLE_ROWS).forEach((r, i) => {
    const tr = table.insertRow();
    for (const [n, c] of r.entries()) {
      const cell = document.createElement(i ? 'td' : 'th');
      if (numeric[n]) cell.className = 'num';
      cell.textContent = c;
      tr.append(cell);
    }
  });
  if (rows.length > TABLE_ROWS) {
    const cap = table.createCaption();
    cap.textContent = `Showing the first ${TABLE_ROWS.toLocaleString()} of ${rows.length.toLocaleString()} rows. "View as text" shows them all.`;
  }
  return table;
}

// Ctrl+F, Ctrl+H and the Find button. A CSV table flips back to text first, so there is something to search.
function findInTab() {
  if (active.compare || active.view) return; // no text on screen to search
  if (showsViewer(active)) toggleTable();
  resting = 'find'; // it may be open already, on a left page that has since gone away
  bringLeft();
  openSearchPanel(view);
  if (!getSearchQuery(view.state).search && lastFind()?.search) { view.dispatch({ effects: setSearchQuery.of(lastFind()) }); openSearchPanel(view); }
}

function toggleTable() {
  if (!isCsv(active) || active.compare) return; // compare covers the table; flipping it now would stick
  active.table = !showsViewer(active);
  renderViewer();
  renderTools();
  renderStatus();
  if (!active.table) view.focus();
  scheduleSession();
}

// ---------- print, export, convert ----------
const EXPORTS = {
  pdf: { label: 'PDF', name: 'PDF', ext: 'pdf' },
  html: { label: 'Web page (HTML)', name: 'Web page', ext: 'html' },
  docx: { label: 'Word document', name: 'Word document', ext: 'docx' },
  txt: { label: 'Plain text', name: 'Plain text', ext: 'txt' },
};

const stemOf = d => (d.path || d.title ? docName(d).replace(/\.[^.]+$/, '') : docName(d).replace(/[\\/:*?"<>|…]/g, '').trim()) || 'untitled';

function pageOf(d) {
  return {
    text: textOf(d).toString(),
    markdown: d.lang === 'markdown',
    mono: !PROSE.has(d.lang),
    title: stemOf(d),
    font: readStack(settings.font),
  };
}

// `to` skips the save dialog (for scripts).
async function exportAs(kind, { d = active, to } = {}) {
  if (!d) return false;
  if (d.view) { flash('Nothing to export here'); return false; }
  const { name, ext } = EXPORTS[kind];
  const dir = d.path ? dirname(d.path) : d.near || settings.folder;
  const p = to || await api.saveDialog((dir ? dir + '\\' : '') + stemOf(d) + '.' + ext, [{ name, extensions: [ext] }]);
  if (!p) return false;
  const page = pageOf(d);
  let r;
  if (kind === 'pdf') r = await api.printPdf(docHtml({ ...page, base: d.path ? fileUrl(dirname(d.path)) + '/' : '' }), p);
  else if (kind === 'docx') r = await api.writeZip(p, docxParts(page.text, page.markdown));
  else {
    const from = d.path && dirname(d.path);
    const out = kind === 'html' ? docHtml({ ...page, way: from ? relUrl(dirname(p), from) ?? fileUrl(from) + '/' : '' }) : page.markdown ? markdownText(page.text) : page.text;
    r = await api.writeFile(p, kind === 'txt' ? out.replace(/\n/g, d.eol) : out, 'utf8', false);
  }
  if (!r.ok) { toast(`Couldn't export: ${r.error}`); return false; }
  flash(`Exported ${basename(p)}`);
  return p;
}

async function printDoc(d = active) {
  if (!d) return false;
  if (d.view) { flash('Open this one in another app to print it'); return false; }
  const r = await api.printDoc(docHtml({ ...pageOf(d), base: d.path ? fileUrl(dirname(d.path)) + '/' : '' }));
  if (!r.ok && !/cancell?ed/i.test(r.error)) toast(`Couldn't print: ${r.error}`);
  return r.ok;
}

function openExport() {
  if (!active || active.view) return;
  openPalette({
    placeholder: `Export ${docName(active)} as…`,
    source: q => rank([
      ...Object.entries(EXPORTS).map(([kind, e]) => ({ label: e.label, detail: '.' + e.ext, run: () => exportAs(kind) })),
      { label: 'Print…', run: () => printDoc() },
    ], q.trim()),
  });
}

// The result opens in a new tab, so the original is never changed.
function convert(fn, ext, d = active) {
  if (!d || d.view) return null;
  let out;
  try {
    out = fn(textOf(d).toString(), sepFor(d));
  } catch (err) {
    toast(`That didn't convert: ${err.message}`);
    return null;
  }
  const n = newDoc({ text: out.replace(/\r\n?/g, '\n'), title: `${stemOf(d)}.${ext}` });
  n.near = d.path ? dirname(d.path) : d.near;
  docs.push(n);
  activate(n);
  return n;
}

// ---------- theme picker ----------
const TONES = [['mono', 'White', 'Black'], ['warm', 'Paper', 'Ink'], ['sage', 'Sage', 'Forest'], ['rose', 'Rose', 'Plum']];
const themesEl = $('#themes');
const openThemes = () => openPrefs('Look');

function renderThemes() {
  renderOwn();
  const grid = themesEl.querySelector('.swatches');
  const focused = [...grid.children].indexOf(document.activeElement);
  grid.textContent = '';
  const dark = isDark();
  for (const [tone, ...names] of TONES) {
    ['light', 'dark'].forEach((theme, i) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      const on = !settings.paper && settings.tone === tone && dark === (theme === 'dark');
      if (on) b.classList.add('current');
      b.setAttribute('aria-pressed', on);
      const page = document.createElement('span');
      page.className = 'sample';
      // The tokens go on the sample only, so the label keeps the page's colours.
      page.dataset.tone = tone;
      page.dataset.theme = theme;
      page.innerHTML = '<i></i><i></i><b></b>';
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = names[i];
      b.append(page, label);
      b.addEventListener('click', () => pickTheme(tone, theme));
      grid.append(b);
    });
  }
  grid.children[focused]?.focus();
  themesEl.querySelector('.follow').setAttribute('aria-pressed', settings.theme === 'system');
}

function pickTheme(tone, theme) {
  // A ready-made set replaces your own colours.
  Object.assign(settings, { tone, theme, paper: '', ink: '' });
  api.saveSettings({ tone, theme, paper: '', ink: '' });
  applySettings();
  if (resting === 'settings') renderPrefs();
}

themesEl.querySelector('.follow').addEventListener('click', () => {
  pickTheme(settings.tone, settings.theme === 'system' ? (isDark() ? 'dark' : 'light') : 'system');
});
// Any paper, any ink. The picker shows the colour in use, so there's always something to start from.
function renderOwn() {
  const css = getComputedStyle(document.documentElement);
  for (const key of ['paper', 'ink']) themesEl.querySelector(`[name=${key}]`).value = isColour(settings[key]) ? settings[key] : css.getPropertyValue(key === 'paper' ? '--page' : '--ink').trim();
  themesEl.querySelector('.reset').disabled = !settings.paper && !settings.ink;
}
let ownTimer = 0;
themesEl.querySelector('.own').addEventListener('input', e => {
  settings[e.target.name] = e.target.value;
  applySettings();
  themesEl.querySelector('.reset').disabled = false;
  // Dragging in the picker sends a colour for every step, so the file is written when it settles.
  clearTimeout(ownTimer);
  ownTimer = setTimeout(() => api.saveSettings({ paper: settings.paper, ink: settings.ink }), 250);
});
themesEl.querySelector('.own').addEventListener('change', renderPrefs);
themesEl.querySelector('.reset').addEventListener('click', () => { clearTimeout(ownTimer); pickTheme(settings.tone, settings.theme); });

// ---------- settings panel ----------
const prefsEl = $('#prefs');
// One list of on/off settings; each row is a button that flips its key.
const PREFS = [
  ['Look', [['turn', 'Turn the page between files']]],
  ['Writing', [
    ['wrap', 'Wrap code by default'], ['lineNums', 'Line numbers in code'], ['proseLineNums', 'Line numbers in notes'],
    ['measure', 'Comfortable line length in notes'], ['quietMarks', "Hide Markdown marks until the cursor's on the line"],
    ['spellcheck', 'Spellcheck in notes'], ['showWhitespace', 'Show spaces and tabs'], ['startBlank', 'Start with a blank page'],
  ]],
  ['Saving', [
    ['trimOnSave', 'Trim spaces at line ends on save'], ['saveOnBlur', 'Save when Recto loses focus'], ['history', 'Keep earlier versions'], ['keepDrafts', 'Keep closed drafts for 30 days'],
  ]],
  ['Windows', [['quickNote', 'Quick note with Ctrl+Alt+N, over any app'], ['background', 'Always ready: start with Windows, stay next to the clock']]],
  ['Online', [['autoUpdate', 'Check for updates'], ['webImages', 'Show pictures from the web in Preview']]],
];
// What each part is set to, so you can see it without opening it.
const PREF_NOW = {
  Look: () => (isColour(settings.paper) || isColour(settings.ink) ? 'Your own' : TONES.find(([t]) => t === settings.tone)[isDark() ? 2 : 1]),
  Writing: () => (settings.spellcheck ? 'Spellcheck on' : 'Spellcheck off'),
  Saving: () => (settings.history ? 'Versions kept' : 'Versions off'),
  Windows: () => (settings.quickNote ? 'Quick note on' : 'Quick note off'),
  Online: () => (settings.autoUpdate ? 'Checks for updates' : 'Update checks off'),
};
let prefPart = 'Look';
let clearArmed = false;
let quickNoteOk = true;

async function togglePref(key) {
  clearArmed = false;
  // "By default" reaches the code tabs already open too, so the switch does what it says straight away.
  if (key === 'wrap') {
    for (const d of docs) if (!PROSE.has(d.lang)) d.wrap = !settings.wrap;
    scheduleSession();
  }
  setSetting(key, !settings[key]);
  if (key === 'quickNote') quickNoteOk = await api.setQuickNote(settings.quickNote);
  renderPrefs();
}

async function clearHistory() {
  if (!clearArmed) { clearArmed = true; return renderPrefs(); }
  clearArmed = false;
  await api.historyClear();
  draftsStale = true;
  renderDays();
  flash('Earlier versions and closed drafts cleared');
  renderPrefs();
}

function prefButton(label, id, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  b.dataset.id = id;
  b.addEventListener('click', onClick);
  return b;
}

let prefsRound = 0;
async function renderPrefs() {
  const round = ++prefsRound, size = await api.historySize();
  if (round !== prefsRound) return;
  const box = prefsEl.querySelector('.groups');
  const focused = document.activeElement?.dataset?.id;
  prefsEl.append(themesEl); // out of the way while the rest is rebuilt
  themesEl.hidden = true;
  const parts = $('#pref-list');
  parts.textContent = '';
  box.textContent = '';
  for (const [title, rows] of PREFS) {
    const part = prefButton('', 'part-' + title, () => { prefPart = title; clearArmed = false; renderPrefs(); });
    part.className = 'row' + (title === prefPart ? ' here' : '');
    part.setAttribute('aria-expanded', title === prefPart);
    for (const [cls, text] of [['n', title], ['dots', ''], ['r', PREF_NOW[title]()]]) part.append(Object.assign(document.createElement('span'), { className: cls, textContent: text }));
    parts.append(part);
    const s = document.createElement('section');
    s.hidden = title !== prefPart;
    box.append(s);
    const heading = text => s.append(Object.assign(document.createElement('h3'), { textContent: text }));
    if (title === 'Look') {
      themesEl.hidden = false;
      renderThemes();
      s.append(themesEl);
      heading('Type');
      for (const [key, label] of [['font', 'Reading font'], ['codeFont', 'Code font']]) {
        const row = document.createElement('div');
        row.className = 'row pick';
        const v = settings[key], name = key === 'codeFont' ? v || 'IBM Plex Mono' : v[0].toUpperCase() + v.slice(1);
        const b = prefButton('Change', key, () => pickFont(key));
        b.className = 'btn';
        b.setAttribute('aria-label', `Change the ${label.toLowerCase()}`);
        row.append(Object.assign(document.createElement('span'), { className: 'n', textContent: label }), Object.assign(document.createElement('span'), { className: 'val', textContent: name }), b);
        s.append(row);
      }
      heading('Page');
      const layouts = document.createElement('div');
      layouts.className = 'seg segment';
      layouts.setAttribute('role', 'group');
      layouts.setAttribute('aria-label', 'Layout');
      for (const l of ['classic', 'page', 'focus']) {
        const b = prefButton(l, 'layout-' + l, () => { clearArmed = false; setLayout(l); renderPrefs(); });
        b.setAttribute('aria-pressed', settings.layout === l);
        b.classList.toggle('on', settings.layout === l);
        layouts.append(b);
      }
      s.append(layouts);
    } else heading(title);
    for (const [key, label] of rows) {
      const b = prefButton(label, key, () => togglePref(key));
      b.className = 'toggle';
      b.dataset.key = key;
      b.setAttribute('aria-pressed', !!settings[key]);
      s.append(b);
      if (key === 'quickNote' && settings.quickNote && !quickNoteOk) s.append(Object.assign(document.createElement('p'), { className: 'warn', textContent: 'Another app is using Ctrl+Alt+N' }));
    }
    if (title === 'Windows') {
      const b = prefButton('Open .txt files with Recto…', 'txt', async () => {
        if (await api.setTxtApp()) toast('Pick Recto in the box Windows opens, then click Always.');
        else flash('That only works in the installed app');
      });
      b.className = 'btn alone';
      s.append(b);
    }
    if (title === 'Saving') {
      const row = document.createElement('div');
      row.className = 'row pick';
      const clear = prefButton(clearArmed ? 'Click again to clear' : 'Clear', 'clear', clearHistory);
      clear.className = 'btn clear';
      clear.disabled = !size;
      row.append(Object.assign(document.createElement('span'), { className: 'n used', textContent: `Versions and drafts use ${sizeLabel(size)}` }), clear);
      s.append(row);
    }
  }
  prefsEl.querySelector(`[data-id="${focused}"]`)?.focus();
}

async function openPrefs(part) {
  if (typeof part === 'string') prefPart = part;
  clearArmed = false;
  quickNoteOk = !settings.quickNote || await api.quickNoteStatus();
  await renderPrefs();
  closePalette();
  goSide('settings');
  bringLeft();
  prefsEl.focus(); // the page, not its first switch: Tab goes there next
}
function closePrefs() {
  resting = 'files';
  restLeft();
  if (active) view.focus();
}

api.onSystemTheme(dark => { systemDark = dark; applySettings(); if (resting === 'settings') renderPrefs(); });

// ---------- first-run setup: a note to Recto ----------
// Every pick applies straight away, so the note restyles itself as you write it.
const setupEl = $('#setup');
const setupForm = setupEl.querySelector('form');
for (const [tone, ...names] of TONES) {
  ['light', 'dark'].forEach((theme, i) => setupForm.look.add(new Option(names[i], `${tone}:${theme}`)));
}

function openSetup() {
  const f = setupForm;
  f.look.value = `${settings.tone}:${isDark() ? 'dark' : 'light'}`;
  f.layout.value = settings.layout;
  f.font.value = settings.font;
  f.menu.value = settings.shellMenu === false ? 'off' : 'on';
  f.desktop.value = settings.desktopShortcut === false ? 'off' : 'on';
  f.start.value = settings.startBlank ? 'blank' : 'resume';
  f.background.value = settings.background ? 'on' : 'off';
  if (!setupEl.open) setupEl.showModal();
  f.querySelector('.go').focus();
}

setupForm.addEventListener('change', e => {
  const { name, value } = e.target;
  if (name === 'look') pickTheme(...value.split(':'));
  if (name === 'layout') setLayout(value);
  if (name === 'font') setSetting('font', value);
  if (name === 'start') setSetting('startBlank', value === 'blank');
});

// Sounds good, Skip and Esc all count as done, so the note only ever shows once by itself.
setupEl.addEventListener('close', async () => {
  settings.setupDone = true;
  const save = { setupDone: true, background: settings.background };
  if (setupEl.returnValue === 'done') {
    Object.assign(save, { shellMenu: setupForm.menu.value === 'on', desktopShortcut: setupForm.desktop.value === 'on', background: setupForm.background.value === 'on' });
    Object.assign(settings, save);
    await api.setupShell({ menu: save.shellMenu, desktop: save.desktopShortcut });
  }
  setupEl.returnValue = '';
  api.saveSettings(save);
  if (active) view.focus();
});

// ---------- sidebar ----------
async function chooseFolder() { const p = await api.folderDialog(); if (p) setFolder(p); }
async function setFolder(p) {
  settings.folder = p;
  folderFiles = null;
  expanded.clear();
  api.saveSettings({ folder: p });
  api.watchFolder(p);
  if (p) {
    settings.recentFolders = [p, ...settings.recentFolders.filter(x => x.toLowerCase() !== p.toLowerCase())].slice(0, 10);
    api.saveSettings({ recentFolders: settings.recentFolders });
    settings.leftHidden = false;
    api.saveSettings({ leftHidden: false });
    setWhere('folder');
    if (resting !== 'files') goSide('files');
    layoutLeft();
    loadFolderFiles();
  }
  renderSidebar();
  renderStatus();
}

async function loadFolderFiles() {
  if (settings.folder) folderFiles = await api.folderFiles(settings.folder);
  folderStale = false;
}
// Files came or went in the folder. The sidebar shows it now; the list behind Go to file waits until it's needed.
let folderStale = false;
api.onFolderChanged(() => { folderStale = true; renderSidebar(); });

let sidebarToken = 0;
async function renderSidebar() {
  if (settings.where !== 'folder') return;
  const token = ++sidebarToken;
  const frag = document.createDocumentFragment();
  if (!settings.folder) {
    const empty = document.createElement('div');
    empty.className = 'side-empty';
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = 'Open a folder';
    b.addEventListener('click', chooseFolder);
    empty.append(b);
    if (settings.recentFolders.length) empty.append(Object.assign(document.createElement('h3'), { textContent: 'Recent folders' }));
    for (const p of settings.recentFolders) {
      const row = document.createElement('button');
      row.className = 'row';
      row.title = p;
      for (const [cls, text] of [['n', basename(p) || p], ['dots', ''], ['r', nearby(p)]]) row.append(Object.assign(document.createElement('span'), { className: cls, textContent: text }));
      row.addEventListener('click', () => openFolder(p));
      empty.append(row);
    }
    frag.append(empty);
  } else {
    const head = document.createElement('div');
    head.className = 'side-head';
    const change = Object.assign(document.createElement('button'), { className: 'btn', textContent: 'Change', title: 'Open a different folder' });
    change.addEventListener('click', openRecentFolder);
    head.append(Object.assign(document.createElement('span'), { className: 'n', textContent: basename(settings.folder) || settings.folder, title: settings.folder }), change);
    frag.append(head);
    const tree = document.createElement('div');
    tree.className = 'tree';
    await addEntries(tree, settings.folder, 0, token);
    frag.append(tree);
  }
  if (token !== sidebarToken) return;
  const keep = sidebarEl.scrollTop, focused = sidebarEl.contains(document.activeElement) && document.activeElement.title;
  sidebarEl.textContent = '';
  sidebarEl.append(frag);
  sidebarEl.scrollTop = keep;
  if (focused) [...sidebarEl.querySelectorAll('.row')].find(r => r.title === focused)?.focus();
}

async function addEntries(parent, dir, depth, token) {
  const entries = await api.listFolder(dir);
  if (token !== sidebarToken) return;
  for (const e of entries) {
    const row = document.createElement('button');
    row.className = 'row' + (e.dir ? ' dir' : '') + (active?.path === e.path ? ' current' : '');
    if (e.dir && expanded.has(e.path)) row.classList.add('open');
    row.style.paddingLeft = 14 + depth * 14 + 'px';
    if (e.dir) row.setAttribute('aria-expanded', expanded.has(e.path));
    row.textContent = e.name;
    row.title = e.path;
    row.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      showMenu(ev.clientX, ev.clientY, [
        !e.dir && { label: 'Open', run: () => openPath(e.path) },
        { label: 'Copy path', run: () => copyPath(e.path) },
        { label: 'Show in File Explorer', run: () => api.reveal(e.path) },
      ]);
    });
    row.addEventListener('click', () => {
      if (e.dir) {
        if (expanded.has(e.path)) expanded.delete(e.path); else expanded.add(e.path);
        renderSidebar();
      } else { if (leftOver) restLeft(); openPath(e.path); }
    });
    parent.append(row);
    if (e.dir && expanded.has(e.path)) await addEntries(parent, e.path, depth + 1, token);
  }
}

// ---------- preview: the note as a printed page ----------
const previews = d => !!d && settings.preview && !zen && PROSE.has(d.lang) && !showsViewer(d);
const previewFrame = previewEl.querySelector('iframe');
let previewTimer = 0;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 200);
}

// The pane is only there when there's a page to show. Code gets the whole window back, and the preview returns with the next note.
function layoutPreview() {
  const on = previews(active);
  document.body.classList.toggle('with-preview', on);
  layoutLeft();
  lineUp();
  if (on) renderPreview();
  renderStatus(); // the word count moves to the page's foot, and back
}

function togglePreview() {
  if (!settings.preview && active && !(PROSE.has(active.lang) && !showsViewer(active))) return flash('Preview works on notes: Markdown and plain text');
  setSetting('preview', !settings.preview);
}

function renderPreview() {
  if (!previews(active)) return;
  const d = active;
  const css = getComputedStyle(document.documentElement);
  const v = n => css.getPropertyValue(n).trim();
  const base = d.path ? fileUrl(dirname(d.path)) + '/' : '';
  const text = view.state.doc.toString();
  const body = text.length > 2e6 ? '<p class="web-picture">This one is too long to preview.</p>' : bodyHtml({ text, markdown: d.lang === 'markdown', web: settings.webImages });
  const se0 = previewFrame.contentDocument?.scrollingElement;
  const ratio = se0 ? se0.scrollTop / Math.max(1, se0.scrollHeight - se0.clientHeight) : 0;
  const words = counts(d).words;
  previewFrame.srcdoc = `<!doctype html><html lang="${/[\u3040-\u30ff]/.test(text) ? 'ja' : 'en-NZ'}"><head><meta charset="utf-8"><base target="_blank"${base ? ` href="${base}"` : ''}>
<style>
  html{scrollbar-width:thin;scrollbar-color:${v('--line-strong')} transparent;background:${v('--surface')};color:${v('--text')};color-scheme:${isDark() ? 'dark' : 'light'}}
  body{box-sizing:border-box;min-height:100vh;display:flex;flex-direction:column;font:${settings.fontSize + 2}px/1.75 ${readStack(settings.font)};max-width:38em;margin:0 auto;padding:64px 56px 36px}
  main{flex:1}
  h1,h2,h3,h4{font-weight:600;line-height:1.3;margin:1.8em 0 .5em;text-wrap:balance}main>:first-child{margin-top:0}
  h1{font-size:1.8em;font-weight:500;margin-bottom:.9em}h2{font-size:1.3em}h3{font-size:1.1em}h4{font-size:1em}
  a{color:${v('--ink')};text-underline-offset:3px}p,ul,ol,pre,blockquote,table{margin:0 0 1em}
  ul,ol{padding-left:1.5em}
  input[type=checkbox]{appearance:none;width:.8em;height:.8em;border:1px solid ${v('--text-3')};border-radius:3px;cursor:pointer;font:inherit;line-height:.75;text-align:center}
  input[type=checkbox]:checked{border-color:${v('--ink')}}input[type=checkbox]:checked::after{content:'✓';font-size:.75em;color:${v('--ink')}}
  input[type=checkbox]:focus-visible,a:focus-visible{outline:2px solid ${v('--ink')};outline-offset:2px}
  code{font:.85em ${v('--font-mono')};background:${v('--surface-2')};padding:.1em .35em;border-radius:3px}
  pre{background:${v('--surface-2')};padding:14px 16px;overflow:auto;border-radius:4px}pre code{background:none;padding:0}
  blockquote{margin-left:0;padding-left:1.2em;border-left:1px solid ${v('--line-strong')};color:${v('--text-2')}}
  hr{border:0;margin:2.4em auto;width:4em;border-top:1px solid ${v('--line-strong')}}img{max-width:100%}
  table{border-collapse:collapse}td,th{border-bottom:1px solid ${v('--line')};padding:6px 24px 6px 0;text-align:left;font-variant-numeric:tabular-nums}th{font-weight:600;border-color:${v('--line-strong')}}
  .web-picture{font:12px ${v('--font-ui')};color:${v('--text-3')};border:1px solid ${v('--line-strong')};border-radius:6px;padding:3px 8px}
  .folio{margin-top:56px;text-align:right;font-size:.8em;color:${v('--text-3')};font-variant-numeric:oldstyle-nums}
  ::selection{background:${v('--mark-strong')}}
  ${PAGE}
</style></head><body><main>${body}</main><footer class="folio">${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}</footer></body></html>`;
  previewFrame.onload = () => {
    const page = previewFrame.contentDocument;
    if (!page) return;
    const se = page.scrollingElement;
    if (se) se.scrollTop = ratio * (se.scrollHeight - se.clientHeight);
    const boxes = [...page.querySelectorAll('input.task')];
    boxes.forEach((b, i) => { b.disabled = false; b.addEventListener('click', e => { e.preventDefault(); tickTask(d, i, boxes.length); }); });
    page.addEventListener('click', e => followLink(e, page, base));
    // The page is a window of its own, so after a click in it Recto wouldn't hear Ctrl+S and the rest.
    page.addEventListener('keydown', e => {
      if (!window.dispatchEvent(new KeyboardEvent('keydown', e))) return e.preventDefault();
      const back = e.ctrlKey && !e.altKey && { z: e.shiftKey ? redo : undo, y: redo }[e.key.toLowerCase()];
      if (back) { e.preventDefault(); view.focus(); back(view); }
    });
  };
}

// The page's nth box is the note's nth "[ ]". Flip that one in the text, as an ordinary edit you can undo.
function tickTask(d, n, total) {
  if (d !== active) return;
  const found = [];
  ensureSyntaxTree(view.state, view.state.doc.length, 2000)?.iterate({ enter: t => { // An empty task isn't one yet, so the page has no box for it.
    if (t.name === 'TaskMarker' && view.state.sliceDoc(t.to, view.state.doc.lineAt(t.to).to).trim()) found.push(t.from); } });
  if (found.length !== total) return flash("Couldn't match that box to the note. Tick it in the text instead");
  const at = found[n] + 1;
  view.dispatch({ changes: { from: at, to: at + 1, insert: /\s/.test(view.state.sliceDoc(at, at + 1)) ? 'x' : ' ' }, userEvent: 'input' });
  view.focus();
}

// Web links go to the browser by themselves. Links to a heading, or to another file of yours, are handled here.
const slug = s => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
function followLink(e, page, base) {
  const href = e.target.closest?.('a')?.getAttribute('href');
  if (!href || /^(https?|mailto):/i.test(href)) return;
  e.preventDefault();
  if (href[0] === '#') {
    let want = href.slice(1);
    try { want = decodeURIComponent(want); } catch {}
    return [...page.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h => slug(h.textContent) === slug(want))?.scrollIntoView({ block: 'start' });
  }
  if (!base && !/^file:/i.test(href)) return flash('Save this note first, so Recto knows where that link starts from');
  let u;
  try { u = new URL(href, base || undefined); } catch { return; }
  if (u.protocol !== 'file:') return;
  let p = u.pathname;
  p = p.replace(/(?:%[0-9a-f]{2})+/gi, s => { try { return decodeURIComponent(s); } catch { return s; } }); // a bare % in a name is just a %
  openPath(u.host ? `\\\\${u.host}${p.replace(/\//g, '\\')}` : p.replace(/^\//, '').replace(/\//g, '\\'));
}

// Keep the preview roughly in step with the editor.
view.scrollDOM.addEventListener('scroll', () => {
  if (!previews(active)) return;
  const se = previewFrame.contentDocument?.scrollingElement;
  const s = view.scrollDOM;
  if (se) se.scrollTop = (s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight)) * (se.scrollHeight - se.clientHeight);
}, { passive: true });

// ---------- right-click menus ----------
const menuEl = $('#menu');

// items: [{ label, key, run }], '-' for a divider; falsy items are skipped.
function showMenu(x, y, items) {
  menuEl.textContent = '';
  for (const it of items) {
    if (!it) continue;
    // No divider at the top or two in a row.
    if (it === '-' && (!menuEl.lastChild || menuEl.lastChild.tagName === 'HR')) continue;
    const li = document.createElement(it === '-' ? 'hr' : 'button');
    if (it !== '-') {
      li.setAttribute('role', 'menuitem');
      li.textContent = it.label;
      if (it.key) { const k = document.createElement('kbd'); k.textContent = it.key; li.append(k); }
      if (it.cls) li.className = it.cls;
      // mousedown, not click, and no focus change, so the editor keeps its selection.
      li.addEventListener('mousedown', e => { e.preventDefault(); closeMenu(); it.run(); });
      li.addEventListener('mousemove', () => pickRow(li));
      li.choose = () => { closeMenu(); it.run(); };
    }
    menuEl.append(li);
  }
  if (menuEl.lastChild?.tagName === 'HR') menuEl.lastChild.remove();
  menuEl.hidden = false;
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
  menuEl.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
}

// The arrow keys walk the menu while the focus stays where it was.
function pickRow(row) {
  for (const b of menuEl.querySelectorAll('.sel')) b.classList.remove('sel');
  row?.classList.add('sel');
  row?.scrollIntoView({ block: 'nearest' });
}
function menuKey(e) {
  const rows = [...menuEl.querySelectorAll('button:not(.muted)')], at = rows.findIndex(r => r.classList.contains('sel'));
  if (e.key === 'Escape') closeMenu();
  else if (e.key === 'ArrowDown') pickRow(rows[(at + 1) % rows.length]);
  else if (e.key === 'ArrowUp') pickRow(rows[at <= 0 ? rows.length - 1 : at - 1]);
  else if (e.key === 'Home') pickRow(rows[0]);
  else if (e.key === 'End') pickRow(rows.at(-1));
  else if (e.key === 'Enter' && at >= 0) rows[at].choose();
  else { if (!['Shift', 'Control', 'Alt', 'ContextMenu'].includes(e.key)) closeMenu(); return; } // any other key: put the menu away and let it through
  e.preventDefault();
  e.stopPropagation();
}

function closeMenu() {
  menuEl.hidden = true;
  delete menuEl.dataset.owner;
}

// The Export button toggles its own menu, so a click on it doesn't count as clicking away.
window.addEventListener('mousedown', e => { if (!menuEl.contains(e.target) && !e.target.closest?.('#tools .export')) closeMenu(); }, true);

// ---------- tool buttons: a few labelled shortcuts that fit the open file ----------
const toolsEl = $('#tools');
const ICONS = {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  preview: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  json: '<path d="M8 4c-2 0-2 1.5-2 3s0 3-2 5c2 2 2 3.5 2 5s0 3 2 3M16 4c2 0 2 1.5 2 3s0 3 2 5c-2 2-2 3.5-2 5s0 3-2 3"/>',
  export: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
};
let toolsKey = '';

// An .svg opens as a picture. This swaps it for its text.
async function editAsText(d) {
  await closeDoc(d);
  closedStack.pop();
  openPath(d.path, { asText: true });
}

function exportMenu(btn) {
  if (menuEl.dataset.owner === 'export') return closeMenu();
  const r = btn.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    ...Object.entries(EXPORTS).map(([kind, e]) => ({ label: e.label, key: '.' + e.ext, run: () => exportAs(kind) })),
    '-',
    { label: 'Print…', run: () => printDoc() },
  ]);
  menuEl.dataset.owner = 'export';
}

function renderTools() {
  const d = active;
  const note = !!d && PROSE.has(d.lang);
  const csv = isCsv(d);
  const svg = d?.view === 'image' && /\.svg$/i.test(d.path);
  // [icon, label, shortcut, run, on]
  const tools = svg ? [['json', 'Edit as text', '', () => editAsText(d)]] : !d || d.view ? [] : [
    note && !csv && ['preview', 'Preview', 'Ctrl+Shift+M', togglePreview, settings.preview],
    csv && ['table', 'Table', '', toggleTable, showsViewer(d)],
    csv && ['json', 'To JSON', '', () => convert(csvToJson, 'json')],
    !note && !csv && ['split', 'Split', '', () => (splitDoc ? setSplit(null) : splitPicker()), !!splitDoc],
    ['export', 'Export', 'Ctrl+Shift+E', null],
    ['copy', 'Copy all', '', copyAll],
  ].filter(Boolean);
  // Only rebuild when the set changes, since the status bar calls this on every keystroke.
  const key = tools.map(t => t[1] + (t[4] ? '+' : '')).join();
  if (key === toolsKey) return;
  toolsKey = key;
  toolsEl.textContent = '';
  for (const [icon, label, keys, run, on] of tools) {
    const b = document.createElement('button');
    b.className = icon + (on ? ' on' : '');
    b.tabIndex = -1;
    b.title = keys ? `${label} (${keys})` : label;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
    b.append(label);
    if (run) b.addEventListener('click', run);
    else b.addEventListener('mousedown', e => { e.preventDefault(); exportMenu(b); });
    toolsEl.append(b);
  }
}
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
document.addEventListener('scroll', e => { if (e.target !== menuEl) closeMenu(); }, true);

// Recto's only trip to the internet: GitHub's release files. Main downloads a newer version by itself.
async function checkForUpdates() {
  flash('Checking…');
  const r = await api.checkUpdate();
  if (r.error) return toast(r.error);
  if (!r.newer) return toast(`You're on the latest version (${r.current}).`);
  toast(`Recto ${r.latest} is out. You have ${r.current}. Downloading it now.`);
}
api.onUpdateReady(v => toast(`Recto ${v} is ready. It'll install when you close Recto.`));
api.onUpdateFailed(() => toast("The update didn't finish downloading. Try Check for updates again in a bit."));

function copyAll() {
  if (!active || active.view) return flash('Nothing to copy here');
  navigator.clipboard.writeText(textOf(active).sliceString(0, undefined, '\r\n')).then(() => flash('Copied'));
}

function copyPath(p) {
  navigator.clipboard.writeText(p).then(() => flash('Path copied'));
}

// The editor and inputs: main tells us what was under the mouse.
api.onContextMenu(p => {
  if (!p.editable && !p.selection) return;
  const act = name => () => api.editAction(name);
  showMenu(p.x, p.y, [
    ...p.suggestions.map(s => ({ label: s, cls: 'suggest', run: () => api.editAction('replace', s) })),
    p.word && !p.suggestions.length && { label: 'No suggestions', cls: 'muted', run: () => {} },
    p.word && { label: `Add "${p.word}" to dictionary`, run: () => api.editAction('learn', p.word) },
    p.word && '-',
    p.editable && p.selection && { label: 'Cut', key: 'Ctrl+X', run: act('cut') },
    p.selection && { label: 'Copy', key: 'Ctrl+C', run: act('copy') },
    p.editable && { label: 'Paste', key: 'Ctrl+V', run: act('paste') },
    p.editable && '-',
    p.editable && { label: 'Select all', key: 'Ctrl+A', run: act('selectAll') },
  ]);
});

function tabMenu(d, x, y) {
  const below = docs.slice(docs.indexOf(d) + 1).filter(t => t !== active); // the open file always sits at the top
  showMenu(x, y, [
    { label: d.pinned ? 'Unpin' : 'Pin', run: () => togglePin(d) },
    d === splitDoc ? { label: 'Close split view', run: () => setSplit(null) } : !d.view && { label: 'Show in split view', run: () => setSplit(d) },
    { label: 'Close', key: 'Ctrl+W', run: () => closeDoc(d) },
    { label: 'Close others', run: () => closeEach(docs.filter(t => t !== d)) },
    d !== active && below.length > 0 && { label: 'Close the ones below it', run: () => closeEach(below) },
    '-',
    d.path && { label: 'Copy path', run: () => copyPath(d.path) },
    d.path && { label: 'Show in File Explorer', run: () => api.reveal(d.path) },
    d.path && !d.view && { label: 'Compare with saved file', run: () => { activate(d); compareSaved(d); } },
    d.path && !d.view && { label: 'File history…', run: () => { activate(d); openHistory(d); } },
    d.path && '-',
    { label: 'Reopen closed file', key: 'Ctrl+Shift+T', run: reopenClosed },
  ]);
}

// ---------- find in files ----------
// With a folder open it searches the folder. Without one, or for `notes`, it searches everything you've been writing in:
// open tabs, recent files and closed drafts.
function openFindInFiles({ notes = false } = {}) {
  const sel = active && view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
  const folder = notes ? null : settings.folder;
  let wait = 0;
  openPalette({
    placeholder: folder ? `Find in ${basename(folder)}` : 'Search your open files, recent files and closed drafts',
    value: sel && !sel.includes('\n') ? sel : '',
    source: q => {
      if (q.length < 2) return [{ label: 'Type at least 2 characters', run: () => view.focus() }];
      // Wait for a short pause in typing before reading files from disk.
      clearTimeout(wait);
      return new Promise(r => { wait = setTimeout(r, 150); })
        .then(() => (folder ? api.searchFolder(folder, q) : searchNotes(q)))
        .then(hits => hits && matchItems(hits, q));
    },
  });
}

// `early` gets what's already in memory, before the disk has answered.
async function searchNotes(q, { loose = false, folder = false, early } = {}) {
  const open = searchOpenDocs(q, loose);
  const paths = [...settings.recent, ...(folder && folderFiles || [])], seen = new Set(docs.filter(d => d.path).map(d => d.path.toLowerCase()));
  const shut = paths.filter(p => { const k = p.toLowerCase(), first = !seen.has(k); seen.add(k); return first; });
  const disk = api.searchFiles(shut, q, loose), kept = await api.listDrafts();
  const near = [...open, ...kept.flatMap(draft => linesWith(draft.text.split('\n'), q, loose).map(h => ({ ...h, draft })))];
  if (near.length) early?.(near.slice(0, 300));
  const files = await disk;
  return files && [...near, ...files].slice(0, 300); // nothing: a newer search took over
}

function linesWith(list, q, loose) {
  const match = matcher(q, loose);
  return list.flatMap((text, i) => { const hits = match(text); return hits ? [{ line: i + 1, hits, ...matcher.around(text, hits) }] : []; });
}

function searchOpenDocs(q, loose) {
  const match = matcher(q, loose), out = [];
  for (const d of [...docs].sort((a, b) => (b === active) - (a === active))) {
    if (d.view) continue;
    const doc = textOf(d);
    let n = 0;
    for (const text of doc.iterLines()) {
      if (out.length >= 300) break;
      n++;
      const hits = match(text);
      if (hits) out.push({ doc: d, path: d.path, line: n, hits, ...matcher.around(text, hits) });
    }
  }
  return out;
}

// One row for each line that matched, under the name of its file. `each`: at most this many a file.
function matchItems(hits, q, { each = Infinity } = {}) {
  const count = new Map(), out = [], named = new Map();
  for (const h of hits) {
    const key = h.doc?.id ?? h.draft?.id ?? h.path.toLowerCase(), n = (count.get(key) || 0) + 1;
    count.set(key, n);
    if (n > each) continue;
    const s = snippet(h.text, h.hits.map(([a, b]) => [a - h.skip, b - h.skip]));
    out.push({
      label: s.text, hits: s.hits, line: h.line, from: key, path: h.path, group: 'In the text',
      file: h.draft ? h.draft.title || noteName(h.draft.text.split('\n', 6)) || 'untitled' : h.doc ? docName(h.doc) : settings.folder && h.path.toLowerCase().startsWith(settings.folder.toLowerCase() + '\\') ? relativeTo(settings.folder, h.path) : basename(h.path),
      state: h.doc ? (h.doc === active ? 'This file' : 'Open') : h.draft ? 'Closed draft' : agoLabel(settings.recentAt[h.path.toLowerCase()]),
      preview: () => peek({ doc: h.doc, path: h.path, draft: h.draft, line: h.line, hits: h.hits }),
      run: () => openHit(h),
    });
  }
  // Two files with one name: the folder goes in front.
  const note = (name, p) => named.set(name, (named.get(name) || new Set()).add(p.toLowerCase()));
  for (const p of [...docs.map(d => d.path), ...settings.recent, ...hits.map(h => h.path)]) if (p) note(basename(p), p);
  for (const i of out) if (i.path && named.get(i.file)?.size > 1) i.file = i.path.split(/[\\/]/).slice(-2).join(' \\ ');
  // The rest of a file's matches are one press away: it opens with Find already filled in.
  for (const [key, n] of count) if (n > each) {
    const at = out.findLastIndex(i => i.from === key), h = hits.find(x => (x.doc?.id ?? x.draft?.id ?? x.path.toLowerCase()) === key);
    out.splice(at + 1, 0, { label: `${n - each} more in this file`, group: out[at].group, file: out[at].file, state: out[at].state, from: key, run: async () => { if (await openHit(h)) findWords(q); } });
  }
  return out;
}

async function openHit(h) {
  if (h.draft) openDraft(h.draft);
  else if (h.doc) activate(h.doc);
  else if (!(await openPath(h.path))) return false;
  if (showsViewer(active)) { if (active.view) return false; toggleTable(); }
  const line = view.state.doc.line(Math.min(h.line, view.state.doc.lines)), at = c => Math.min(line.from + c, line.to);
  const d = active, go = () => { if (d === active) view.dispatch({ selection: { anchor: at(h.hits[0][0]), head: at(h.hits[0][1]) }, effects: EditorView.scrollIntoView(at(h.hits[0][0]), { y: 'center' }) }); };
  go();
  requestAnimationFrame(go); // after activate() has put the scroll back
  view.focus();
  return true;
}

function findWords(q) {
  openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: q.split(/\s+/)[0], literal: true })) });
}

// ---------- empty state ----------
// The last folder is the part that tells two files apart. The whole path is on hover.
const nearby = p => dirname(p).split('\\').filter(Boolean).at(-1) || '';
// A folder that's gone gets dropped from the list instead of failing every time.
async function openFolder(p) {
  const r = await api.readFile(p);
  if (r.dir) return setFolder(p);
  settings.recentFolders = settings.recentFolders.filter(x => x.toLowerCase() !== p.toLowerCase());
  api.saveSettings({ recentFolders: settings.recentFolders });
  renderSidebar();
  toast(`${basename(p)}: that folder isn't there any more.`);
}

function openRecentFolder() {
  const list = settings.recentFolders.map(p => ({ label: basename(p) || p, title: p, detail: p === settings.folder ? 'current' : nearby(p), group: 'Recent folders', run: () => openFolder(p) }));
  const other = [{ label: 'Choose another folder…', group: 'Or', run: chooseFolder }, settings.folder && { label: 'Close this folder', group: 'Or', run: () => setFolder(null) }].filter(Boolean);
  openPalette({ placeholder: 'Open a folder', source: q => [...rank(list, q), ...rank(other, q)] });
}

// ---------- save when Recto loses focus ----------
window.addEventListener('blur', () => {
  if (settings.saveOnBlur) for (const d of docs) if (d.path && isDirty(d) && !d.changedOnDisk && !d.missing) save(d, { quiet: true });
});

// ---------- shortcuts ----------
function showShortcuts() {
  const list = [
    ['Ctrl+P', 'Find a file, or words you wrote ( : line, @ symbol, > command)'], ['Ctrl+Shift+P', 'Commands'], ['Ctrl+N / O / S', 'New, open, save'],
    ['Ctrl+W', 'Close file'], ['Ctrl+Shift+T', 'Reopen closed file'], ['Ctrl+Tab', 'Next file'], ['Ctrl+1–9', 'Jump to an open file'],
    ['Ctrl+F / H', 'Find, replace'], ['Ctrl+Shift+F', 'Find in folder, or search your notes'], ['Ctrl+D', 'Select next match'], ['Ctrl+Shift+L', 'Cursor on each line'],
    ['Alt+drag', 'Column select'], ['Ctrl+Shift+D', 'Duplicate line'], ['Ctrl+Shift+K', 'Delete line'],
    ['Ctrl+Shift+↑ ↓', 'Move line'], ['Ctrl+/', 'Toggle comment'], ['Ctrl+J', 'Join lines'], ['Ctrl+L', 'Select line'],
    ['Ctrl+G / R', 'Go to line, symbol'], ['Ctrl+B / Ctrl+K B', 'Left page'], ['Ctrl+B / I', 'Bold, italic (Markdown)'], ['Ctrl+Shift+M', 'Preview'],
    ['Ctrl+K Z / F11', 'Focus mode'], ['Ctrl+,', 'Settings'], ['Alt+Z', 'Word wrap'], ['Ctrl+= / - / 0', 'Zoom'], ['Ctrl+Shift+E', 'Export or print'],
  ];
  openPalette({ placeholder: 'Keyboard shortcuts', source: q => rank(list.map(([k, label]) => ({ label, key: k, run: () => view.focus() })), q) });
}

// Markdown bold/italic: only while typing in a Markdown tab, so Ctrl+B stays "left page" everywhere else.
const isMdEditing = () => active?.lang === 'markdown' && !showsViewer(active) && view.hasFocus;
function mdMark(mark) {
  const { from, to } = view.state.selection.main;
  const r = markToggle(view.state.doc.toString(), from, to, mark);
  view.dispatch({ changes: { from: r.from, to: r.to, insert: r.insert }, selection: { anchor: r.anchor, head: r.head }, userEvent: 'input' });
}
function mdCommand(mark, name) {
  if (active?.lang !== 'markdown' || showsViewer(active)) return flash(`${name} works in Markdown notes`);
  view.focus();
  mdMark(mark);
}
async function pasteImage(file) {
  const d = active;
  if (!d.path) return flash('Save the note first, then paste images');
  const r = await api.saveImage(d.path, new Uint8Array(await file.arrayBuffer()), imageName(basename(d.path), new Date()));
  if (!r.ok) return flash(r.error);
  if (d !== active) return flash('Image saved in the images folder');
  const insert = `![](${r.rel})`, at = view.state.selection.main;
  view.dispatch({ changes: { from: at.from, to: at.to, insert }, selection: { anchor: at.from + insert.length }, userEvent: 'input.paste' });
}
$('#editor').addEventListener('paste', e => {
  if (!isMdEditing()) return;
  const text = e.clipboardData?.getData('text/plain') || '';
  // Word, Excel and web pages put text and a picture on the clipboard together: that stays a text paste.
  const image = !text && [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && i.type.startsWith('image/'));
  if (image) { e.preventDefault(); e.stopPropagation(); pasteImage(image.getAsFile()); return; }
  const { from, to } = view.state.selection.main;
  const url = text.trim();
  if (from === to || !/^https?:\/\/\S+$/.test(url)) return;
  e.preventDefault();
  e.stopPropagation();
  const insert = `[${view.state.sliceDoc(from, to)}](${url})`;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.paste' });
}, true);

let chord = 0;
const chordKeys = {
  z: toggleZen,
  b: toggleLeft,
  u: () => text(s => s.toUpperCase()),
  l: () => text(s => s.toLowerCase()),
};

window.addEventListener('keydown', e => {
  // Behind a question box nothing changes, not even with Ctrl+Z, which Windows would send to the words all the same.
  if (document.querySelector('dialog[open]')) { if (e.ctrlKey && /^[zy]$/i.test(e.key) && !e.target.matches('input, textarea')) e.preventDefault(); return; }
  if (!menuEl.hidden) { menuKey(e); if (e.defaultPrevented || ['Shift', 'Control', 'Alt', 'ContextMenu'].includes(e.key)) return; }
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  if (chord) {
    if (['control', 'shift', 'alt', 'meta'].includes(k)) return; // Ctrl pressed again for Ctrl+K Ctrl+U
    clearTimeout(chord);
    chord = 0;
    $('#chord').hidden = true;
    if (chordKeys[k]) { e.preventDefault(); e.stopPropagation(); chordKeys[k](); }
    return;
  }
  let run = null;
  if (ctrl && !e.altKey) {
    if (e.shiftKey) {
      run = { p: () => openCommands(), f: () => openFindInFiles(), s: () => save(active, { as: true }), t: reopenClosed, e: openExport, m: togglePreview, tab: () => cycle(-1) }[k];
    } else {
      run = {
        n: newFile, o: openDialog, s: () => save(), w: closeActive, p: () => openGoTo(),
        g: () => openGoTo(':'), r: () => openGoTo('@'),
        b: isMdEditing() ? () => mdMark('**') : toggleLeft, i: isMdEditing() && (() => mdMark('*')),
        f: active && findInTab, h: active && findInTab,
        ',': openPrefs, tab: () => cycle(1), pagedown: () => cycle(1), pageup: () => cycle(-1), j: joinLines,
        '=': () => zoom(1), '+': () => zoom(1), '-': () => zoom(-1), 0: () => zoom(0),
        k: () => { $('#chord').hidden = false; chord = setTimeout(() => { chord = 0; $('#chord').hidden = true; }, 1500); },
      }[k];
      if (!run && !active && (k === 'f' || k === 'h')) run = () => flash('Open a file first, then search in it');
      if (!run && /^[1-9]$/.test(k)) run = () => { const d = k === '9' ? docs.at(-1) : docs[Number(k) - 1]; if (d) activate(d); };
    }
  } else if (e.altKey && !ctrl && k === 'z') run = toggleWrap;
  else if (e.key === 'F1') run = showShortcuts;
  else if (e.key === 'F9') run = () => lines(ls => [...ls].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  else if (e.key === 'F11') run = toggleZen;
  else if (e.key === 'Escape' && document.querySelector('.cm-tooltip-autocomplete')) return; // it closes the suggestions first
  else if (e.key === 'Escape' && active?.compare) run = closeCompare;
  else if (e.key === 'Escape' && resting === 'settings') run = closePrefs;
  else if (e.key === 'Escape' && leftOver && !paletteOpen() && resting === 'files') run = () => { restLeft(); view.focus(); };
  else if (e.key === 'Escape' && zen && !document.querySelector('.cm-panel')) run = toggleZen;
  // Nothing open: just start typing, and it's a new note.
  else if (!active && !ctrl && !e.altKey && e.key.length === 1 && !leftEl.contains(e.target)) newFile();
  if (run && paletteOpen()) run = fromBox(e, k, run);
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}, true);
// The box on the left page has the focus. Keys about files and pages still work from there. Keys that change the words don't,
// since you can't see what they'd do, and Esc and the arrows belong to the box.
function fromBox(e, k, run) {
  const plain = e.ctrlKey && !e.shiftKey;
  if (k === 'escape' || k === 'f9' || (plain && 'jki'.includes(k)) || (plain && !paletteIdle() && 'np'.includes(k))) return null;
  if (k === 's' || k === 'b' || '=+-0'.includes(k)) return run;
  return () => { closePalette(); run(); };
}

window.addEventListener('wheel', e => {
  if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }
}, { passive: false });

// The list's own box still has the focus for a moment after it's hidden, and typing would go into it.
// Picked or cancelled with the box still focused: a left page that was only out for the list goes away again.
document.addEventListener('palette-closed', () => {
  hidePeek();
  peeks.clear();
  peeked = null; // another app may change it before the next look
  const at = document.activeElement, stayed = at === document.body || (leftEl.contains(at) && !$('#palette').contains(at));
  if (leftOver && resting === 'files' && !stayed) leftOver = false;
  layoutLeft();
  renderSide();
  if (document.activeElement !== document.body && !$('#palette').contains(document.activeElement)) return;
  if (active) view.focus(); else document.activeElement.blur();
});

emptyEl.addEventListener('click', newFile);

// A click on one of the page's buttons gives the cursor back to the words, so you can carry on typing. Tab and Enter keep their place.
function backToWords() {
  setTimeout(() => {
    const at = document.activeElement;
    if ((at === document.body || at?.matches('button')) && active && !$('#editor').hidden && menuEl.hidden && !paletteOpen() && !document.querySelector('dialog[open]')) view.focus();
  });
}
// By the path the click took: some buttons are drawn again by their own click, so the old one has left the page by now.
document.addEventListener('click', e => { if (e.detail && e.composedPath().some(n => n.matches?.('#tools, #status, #side, .two, #show-left, #brand'))) backToWords(); });

// ---------- start ----------
function openWelcome() {
  const d = newDoc({ text: WELCOME, title: 'Welcome.md' });
  docs.push(d);
  activate(d);
}

(async () => {
  const st = await api.loadState();
  settings = { ...settings, ...st.settings };
  if (!TONES.some(([t]) => t === settings.tone)) settings.tone = 'mono'; // Cloud and Slate became White and Black in 1.0
  systemDark = st.systemDark;
  if (st.settings.where === undefined && st.settings.sidebar && settings.folder) settings.where = 'folder'; // the sidebar, before 1.0
  version = st.version;
  applySettings();
  await restoreSession(st.session);
  restored = true;
  const files = [...st.files];
  while (files.length || waiting.length) { const p = files.shift() ?? waiting.shift(); st.opened = true; await openPath(p); }
  if (settings.folder) { loadFolderFiles(); api.watchFolder(settings.folder); }
  // A blank start opens a fresh page even when unsaved drafts came back, unless a file was opened.
  if (settings.startBlank && !st.opened) newFile();
  else if (!settings.setupDone && !docs.length) openWelcome();
  if (!active) activate(null);
  renderSide();
  document.body.classList.add('ready');
  if (active && !$('#editor').hidden) view.focus(); // a hidden page can't take the focus, so ask again now
  if (st.lost) lostNote(st.lost);
  api.quickReady();
  if (!settings.setupDone) openSetup();
  else if (st.settings.background === undefined && $('#toast').hidden) { // once, for anyone who had Recto before it could do this
    api.saveSettings({ background: false });
    if (settings.quickNote) toast('New: Ctrl+Alt+N opens a small note over any app. Settings (Ctrl+,) can keep it ready all the time.');
  }
})();

// For poking at Recto from the console.
window.__recto = {
  docs: () => docs, active: () => active, view, openPath, newFile, save, closeDoc, sessionData, isDirty, setSetting,
  undo: () => undo(view), settings: () => settings, pickEncoding, openFindInFiles, tabMenu,
  exportAs, printDoc, openExport, convert, csvToJson, jsonToCsv, openThemes, pickTheme, setLayout, toggleZen, toggleTable,
  toggleLineNums, restoreSession, openSetup, checkForUpdates, setSplit, side, setLanguage,
  compareWith, closeCompare, toggleLeft, openGoTo, openCommands, readAs, openDrafts, togglePreview, docName, restoreCompare, compareSaved, compareTab, openHistory, openPrefs, activate,
};
