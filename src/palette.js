// One list on the left page, used for files, words, commands, lines, symbols, languages and fonts.
// source(query, more) returns [{ label, detail, hits, group, run, preview }], or a Promise of that list, or null for "nothing typed yet".
// A source with slow rows returns the quick ones straight away (with .pending set) and hands the full list to more() later.
const el = document.getElementById('palette');
const input = el.querySelector('input');
const list = el.querySelector('ul');
const RESTING = input.placeholder; // what the box says when it's waiting to be used

let source = null, items = [], sel = 0, onCancel = null, onBack = null, done = true, open = false, idle = false, pending = false, wantsFirst = false;

const tell = name => document.dispatchEvent(new Event(name));

export function openPalette({ placeholder = '', value = '', source: src, cancel, back = null, kind = '' }) {
  if (open && !done) onCancel?.(); // one list opened from another: let the first one tidy up
  source = src;
  onCancel = cancel || null;
  onBack = back;
  done = false;
  open = true;
  idle = false;
  el.dataset.kind = kind;
  input.placeholder = placeholder;
  input.value = value;
  el.classList.add('open');
  tell('palette-open'); // the left page makes room for it before it takes the focus
  if (document.activeElement !== input) input.focus();
  input.setSelectionRange(value.length, value.length);
  refresh();
}

export const paletteOpen = () => open;
export const paletteIdle = () => open && idle;
export const paletteKind = () => (open ? el.dataset.kind : '');

export function closePalette(cancelled = true) {
  if (!open) return;
  open = false;
  source = null;
  items = [];
  el.classList.remove('open');
  delete el.dataset.kind;
  list.textContent = '';
  input.value = '';
  input.placeholder = RESTING;
  if (cancelled && !done) onCancel?.();
  done = true;
  tell('palette-closed');
}

// For a list whose source has fresh rows, like files that just appeared.
export const refreshPalette = () => { if (open && source) refresh(); };

let token = 0;
function refresh() {
  const t = ++token;
  wantsFirst = false;
  const fresh = fn => got => { if (t === token && open && got) fn(got); };
  const r = source(input.value, fresh(got => show(got, true)));
  // Slow sources (find in files) answer later; drop answers to older queries.
  if (r && typeof r.then === 'function') r.then(fresh(got => show(got)));
  else show(r);
}

// `added`: more rows for the same words, so keep the row you'd walked down to.
function show(got, added = false) {
  const wasIdle = idle;
  idle = !got;
  pending = !!got?.pending;
  const at = added ? sel : input.value ? 0 : Math.max(0, (got || []).findIndex(i => i.current));
  items = (got || []).slice(0, 300);
  sel = Math.min(at, Math.max(0, items.length - 1));
  render();
  if (idle !== wasIdle) tell('palette-idle');
  if (items.length && wantsFirst) return choose(0);
  if (items.length) items[sel].preview?.(); else if (!pending) tell('palette-nothing');
}

function highlighted(text, hits) {
  const frag = document.createDocumentFragment();
  if (!hits?.length) { frag.append(text); return frag; }
  const set = new Set(hits);
  let run = '', inHit = false;
  const flush = () => {
    if (!run) return;
    if (inHit) { const b = document.createElement('b'); b.textContent = run; frag.append(b); } else frag.append(run);
    run = '';
  };
  for (let i = 0; i < text.length; i++) {
    const h = set.has(i);
    if (h !== inHit) { flush(); inHit = h; }
    run += text[i];
  }
  flush();
  return frag;
}

const span = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
const head = (cls, ...kids) => { const h = document.createElement('div'); h.className = cls; h.append(...kids); return h; };

function render() {
  list.textContent = '';
  list.hidden = idle;
  if (onBack) {
    const b = Object.assign(document.createElement('button'), { className: 'btn back', textContent: 'Back', type: 'button' });
    b.addEventListener('mousedown', e => { e.preventDefault(); goBack(); });
    list.append(head('backrow', b));
  }
  if (!items.length) {
    if (!pending && !idle) list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Nothing matches' }));
    return;
  }
  let group = null, file = null;
  items.forEach((it, i) => {
    if (it.group && it.group !== group) { group = it.group; file = null; list.append(head('group', it.group)); }
    if (it.file && (it.from ?? it.file) !== file) { file = it.from ?? it.file; list.append(head('from', span('', it.file), span('state', it.state || ''))); }
    const li = document.createElement('li');
    if (i === sel) li.className = 'sel';
    if (it.line) { li.classList.add('words'); li.append(span('l', it.line)); }
    const label = span('label', '');
    if (it.font) label.style.fontFamily = it.font;
    label.append(highlighted(it.label, it.hits));
    li.append(label);
    if (it.title) li.title = it.title;
    if (it.detail) li.append(span('dots', ''), span('detail', it.detail));
    if (it.key) { const k = document.createElement('kbd'); k.textContent = it.key; li.append(span('dots', ''), k); }
    li.addEventListener('mousedown', e => { e.preventDefault(); if (e.button === 0) choose(i); });
    // Only where the mouse really moved: rows sliding under a still mouse shouldn't steal the arrow keys' place.
    li.addEventListener('mousemove', e => { if (sel !== i && (e.movementX || e.movementY)) { sel = i; mark(false); } });
    list.append(li);
  });
}

function mark(scroll = true) {
  [...list.querySelectorAll('li')].forEach((li, i) => {
    li.classList.toggle('sel', i === sel);
    if (i === sel && scroll) li.scrollIntoView({ block: 'nearest' });
  });
  items[sel]?.preview?.();
}

function choose(i) {
  const it = items[i];
  if (!it) { wantsFirst = pending; return; } // Enter before the first answer: take it when it comes
  done = true;
  closePalette(false);
  return it.run();
}

// Take the row that's picked out, for a click on the page it's showing.
export const takePicked = () => (open && !idle ? choose(sel) : null);

function goBack() {
  const back = onBack;
  done = true;
  closePalette(false);
  back();
}

input.addEventListener('focus', () => { if (!open) tell('palette-wanted'); });
input.addEventListener('input', refresh);
input.addEventListener('keydown', e => {
  if (!open) return;
  const step = n => { if (items.length) { sel = Math.max(0, Math.min(items.length - 1, sel + n)); mark(); } e.preventDefault(); };
  if (e.isComposing) { /* the arrows and Enter belong to the Japanese keyboard until the word is picked */ }
  else if (e.key === 'ArrowDown' && idle) { e.preventDefault(); tell('palette-down'); }
  else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) step(1);
  else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p' && !e.shiftKey)) step(-1);
  else if (e.key === 'PageDown') step(10);
  else if (e.key === 'PageUp') step(-10);
  else if (e.key === 'Enter') { choose(sel); e.preventDefault(); }
  else if (e.key === 'Backspace' && !input.value && onBack) { goBack(); e.preventDefault(); }
  else if (e.key === 'Escape') { closePalette(); e.preventDefault(); }
  e.stopPropagation();
});
// A click on the list's padding keeps the list open (the rows already do this).
list.addEventListener('mousedown', e => { if (!e.target.closest('li')) e.preventDefault(); });
input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) closePalette(); }, 0));
