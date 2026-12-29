// Find, on the left page. CodeMirror does the searching; this is Recto's own set of controls, with every match listed under them.
import { SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, replaceAll, closeSearchPanel } from '@codemirror/search';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { undo, redo } from '@codemirror/commands';
import { snippet } from './util.js';
import matcher from '../match.js';

const SLICE = 500000;
const MOST = 10000; // 5,000 matches, two ends each: counting stops here, so one letter in a huge log doesn't hold up typing
const LISTED = 200;

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

let last = null;
export const lastFind = () => last; // so the next file you look in starts with the same words

export function findPanel(view) {
  let query = getSearchQuery(view.state), timer = 0;
  const field = (label, value) => {
    const f = el('input', { type: 'text', className: 'field', placeholder: label, value, spellcheck: false });
    f.setAttribute('aria-label', label);
    return f;
  };
  const find = field('Find in this file', query.search), swap = field('Replace with', query.replace);
  find.setAttribute('main-field', 'true'); // where openSearchPanel puts the cursor
  const count = el('span', { className: 'count' });
  count.setAttribute('role', 'status');
  const button = (label, title, run) => {
    const b = el('button', { type: 'button', textContent: label, title });
    b.addEventListener('click', run);
    return b;
  };
  const toggle = (label, title) => {
    const b = button(label, title, () => { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); commit(); });
    return b;
  };
  const on = b => b.getAttribute('aria-pressed') === 'true';
  const matchCase = toggle('Case', 'Match capitals'), whole = toggle('Word', 'Whole words only'), regexp = toggle('Pattern', 'Search with a regular expression');

  function commit() {
    const next = new SearchQuery({ search: find.value, replace: swap.value, caseSensitive: on(matchCase), wholeWord: on(whole), regexp: on(regexp), literal: !on(regexp) });
    last = next;
    if (!next.eq(query)) { query = next; view.dispatch({ effects: setSearchQuery.of(next) }); }
    recount();
  }
  // A big file is counted a slice at a time, so typing and moving about never wait for it.
  // Limit: a regex match that runs across two slices isn't counted. Only files over SLICE have more than one.
  let found = [], counted = true, round = 0;
  function recount() {
    clearTimeout(timer);
    found = [];
    counted = !query.valid;
    const mine = ++round, { state } = view;
    let at = 0;
    const slice = () => {
      if (mine !== round) return;
      const to = at + SLICE >= state.doc.length ? state.doc.length : state.doc.lineAt(at + SLICE).to;
      const cursor = query.getCursor(state, at, to);
      for (let m = cursor.next(); !m.done && found.length < MOST; m = cursor.next()) found.push(m.value.from, m.value.to);
      at = to + 1;
      counted = at > state.doc.length || found.length >= MOST;
      label();
      if (!counted) timer = setTimeout(slice);
    };
    if (counted) label(); else slice();
  }
  // Every match with its line, so you can go straight to the one you mean.
  const hits = el('div', { className: 'body hits' });
  let listed = '';
  function list(at) {
    const { doc } = view.state, n = Math.min(found.length, LISTED * 2), key = [n, found[0], found[n - 1], doc.length, query.search].join();
    if (key !== listed) {
      listed = key;
      hits.textContent = '';
      for (let i = 0; i < n; i += 2) {
        const from = found[i], to = found[i + 1], line = doc.lineAt(from), hit = [from - line.from, Math.min(to, line.to) - line.from], { text, skip } = matcher.around(line.text, [hit]), s = snippet(text, [[hit[0] - skip, hit[1] - skip]], 70);
        const words = el('span', { className: 't' }), a = s.hits[0] ?? 0, b = (s.hits.at(-1) ?? -1) + 1;
        words.append(s.text.slice(0, a), el('b', { textContent: s.text.slice(a, b) }), s.text.slice(b));
        const row = el('button', { type: 'button', className: 'row' }, el('span', { className: 'l', textContent: line.number }), words);
        row.addEventListener('click', () => view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) }));
        hits.append(row);
      }
      if (found.length > n) hits.append(el('p', { className: 'more', textContent: `Showing the first ${LISTED}` }));
    }
    [...hits.querySelectorAll('.row')].forEach((r, i) => {
      const on = i === at - 1;
      if (on && !r.classList.contains('here')) r.scrollIntoView({ block: 'nearest' });
      r.classList.toggle('here', on);
    });
  }
  function label() {
    const bad = !!query.search && !query.valid, total = found.length / 2;
    const { from, to } = view.state.selection.main;
    let at = 0;
    for (let i = 0; i < found.length && !at; i += 2) if (found[i] === from && found[i + 1] === to) at = i / 2 + 1;
    count.textContent = !query.search ? '' : bad ? "That pattern doesn't work" : !total ? (counted ? 'No matches' : 'Searching…')
      : `${at ? `${at} of ` : ''}${total.toLocaleString()}${!counted || found.length >= MOST ? '+' : ''}${at ? '' : total === 1 ? ' match' : ' matches'}`;
    find.classList.toggle('none', bad || (!!query.search && counted && !total));
    list(at);
  }
  const show = () => {
    if (find.value !== query.search) find.value = query.search;
    if (swap.value !== query.replace) swap.value = query.replace;
    matchCase.setAttribute('aria-pressed', query.caseSensitive);
    whole.setAttribute('aria-pressed', query.wholeWord);
    regexp.setAttribute('aria-pressed', query.regexp);
    recount();
  };
  find.addEventListener('input', commit);
  swap.addEventListener('input', commit);

  const close = button('×', 'Close (Esc)', () => { closeSearchPanel(view); view.focus(); });
  close.className = 'shut';
  close.setAttribute('aria-label', 'Close');
  const dom = el('div', { className: 'cm-search' },
    find, swap,
    el('div', { className: 'group' }, matchCase, whole, regexp),
    el('div', { className: 'group' }, button('Replace', 'Enter in the "Replace with" box', () => replaceNext(view)), button('Replace all', '', () => replaceAll(view))),
    el('div', { className: 'group tally' }, count, button('Previous', 'Shift+Enter', () => findPrevious(view)), button('Next', 'Enter', () => findNext(view)), close),
    hits);
  dom.addEventListener('keydown', e => {
    if (runScopeHandlers(view, e, 'search-panel')) return e.preventDefault();
    // On a button, undo means the words: Replace all is the thing you'd want back.
    const k = e.ctrlKey && !e.altKey && e.key.toLowerCase();
    if ((k === 'z' || k === 'y') && !e.target.matches('input')) { e.preventDefault(); return void (k === 'y' || e.shiftKey ? redo : undo)(view); }
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target === find) { e.preventDefault(); (e.shiftKey ? findPrevious : findNext)(view); }
    if (e.target === swap) { e.preventDefault(); replaceNext(view); }
  });
  show();
  return {
    dom,
    top: true,
    mount: () => { document.dispatchEvent(new Event('find-open')); find.select(); },
    update(u) {
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(setSearchQuery) && !e.value.eq(query)) { query = e.value; show(); }
      if (u.selectionSet && !u.docChanged) label();
      if (u.docChanged) { round++; clearTimeout(timer); timer = setTimeout(recount, 200); }
    },
    destroy: () => { round++; clearTimeout(timer); document.dispatchEvent(new Event('find-closed')); },
  };
}
