// The quick note: a small page of its own, so it opens at once and doesn't need the rest of Recto.
// A plain text box is enough here. The words live in the main process's quick.json until Recto has them as a tab.
import { nextListMark, readStack } from './util.js';
import { isColour, isDarkPaper, ownColours } from './colour.js';

const api = window.recto;
const $ = s => document.querySelector(s);
const note = $('#note'), state = $('#state');
let saved = '', timer = 0;

const say = text => { state.textContent = state.title = text; };

async function keep() {
  clearTimeout(timer);
  const text = note.value;
  if (text === saved) return true;
  const ok = await api.quickSave(text).catch(() => false);
  if (ok) saved = text;
  if (!ok) say("Can't save this right now. It's safe while the note's open.");
  else if (stuck) say('');
  stuck = !ok;
  return ok;
}
let stuck = false;
note.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(keep, 250); });
window.addEventListener('blur', keep);

async function tuckAway() {
  if (await keep()) api.quickHide();
}

// Done with this one: it becomes a tab, and the next note starts blank.
// The box empties first, so losing focus can't save the same words again, and you can type straight on.
async function finish(how) {
  const text = note.value;
  if (!text.trim()) return how === 'new' ? undefined : how === 'open' ? api.quickDone('', how) : tuckAway();
  clearTimeout(timer);
  note.value = saved = '';
  if (await api.quickDone(text, how).catch(() => false)) return say('');
  note.value = text + (note.value && '\n' + note.value);
  say("That didn't save, so it's still here.");
}
// Recto is quitting. If the words can't be kept, stay: this is the only copy.
window.addEventListener('beforeunload', e => {
  if (note.value === saved || !note.value.trim() || api.quickSaveSync(note.value)) return;
  e.preventDefault();
  say("Can't save this. Cut it and paste it somewhere safe, then quit.");
});
$('#copy').addEventListener('click', () => finish('copy'));
$('#open').addEventListener('click', () => finish('open'));

// Lists carry on, as they do in Recto. execCommand keeps Ctrl+Z working.
function listEnter() {
  const at = note.selectionStart;
  if (at !== note.selectionEnd) return false;
  const from = note.value.lastIndexOf('\n', at - 1) + 1, end = note.value.indexOf('\n', at);
  const line = note.value.slice(from, end < 0 ? undefined : end), mark = nextListMark(line);
  if (mark === null || (mark && !nextListMark(line.slice(0, at - from)))) return false;
  if (mark) return document.execCommand('insertText', false, '\n' + mark);
  note.setSelectionRange(from, from + line.length);
  return document.execCommand('delete');
}

window.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return; // Enter and Esc belong to the Japanese keyboard while it's open
  const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey, k = e.key.toLowerCase();
  let run = null;
  if (k === 'escape') run = tuckAway;
  else if (ctrl && k === 'enter') run = () => finish('copy');
  else if (ctrl && k === 'n') run = () => finish('new');
  else if (ctrl && k === 'o') run = () => finish('open');
  else if (k === 'enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && e.target === note) { if (listEnter()) e.preventDefault(); return; }
  if (run) { e.preventDefault(); run(); }
});

function dress({ dark, tone, paper, ink, font, fontSize, spellcheck }) {
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.tone = tone;
  if (isColour(paper)) root.dataset.theme = isDarkPaper(paper) ? 'dark' : 'light';
  ownColours(root, { paper, ink });
  root.style.setProperty('--font-read', readStack(font));
  root.style.setProperty('--font-size', fontSize + 'px');
  note.spellcheck = spellcheck;
}

api.onQuickTuck(tuckAway);
// Every time it opens: today's theme, and the words if Recto has taken them since.
api.onQuickShow(({ look, text }) => {
  dress(look);
  if (note.value === saved && text !== saved) note.value = saved = text;
  note.focus();
});

api.quickLoad().then(({ look, text, lost }) => {
  dress(look);
  note.value = saved = text;
  note.setSelectionRange(text.length, text.length);
  if (lost) say("Couldn't read your last note, so Recto kept a copy. Open Recto to see where.");
  document.body.classList.add('ready');
  note.focus();
});
