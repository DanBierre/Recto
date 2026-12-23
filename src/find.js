// The find bar. CodeMirror does the searching; this is Recto's own set of controls, with a match count.
import { SearchQuery, setSearchQuery, getSearchQuery, findNext, findPrevious, replaceNext, replaceAll, closeSearchPanel } from '@codemirror/search';
import { runScopeHandlers } from '@codemirror/view';

const SLICE = 500000;
const MOST = 10000; // 5,000 matches, two ends each: // counting stops here, so one letter in a huge log doesn't hold up typing

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

export function findPanel(view) {
  let query = getSearchQuery(view.state), timer = 0;
  const field = (label, value) => {
    const f = el('input', { className: 'field', placeholder: label, value, spellcheck: false });
    f.setAttribute('aria-label', label);
    return f;
  };
  const find = field('Find', query.search), swap = field('Replace with', query.replace);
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
  const matchCase = toggle('Case', 'Match capitals'), whole = toggle('Word', 'Whole words only'), regexp = toggle('Regex', 'Search with a regular expression');

  function commit() {
    const next = new SearchQuery({ search: find.value, replace: swap.value, caseSensitive: on(matchCase), wholeWord: on(whole), regexp: on(regexp), literal: !on(regexp) });
    if (!next.eq(query)) { query = next; view.dispatch({ effects: setSearchQuery.of(next) }); }
    recount();
  }
  // A big file is counted a slice at a time, so typing and moving about never wait for it.
  // ponytail: a regex match that runs across two slices isn't counted. Only files over SLICE have more than one.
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
  function label() {
    const bad = !!query.search && !query.valid, total = found.length / 2;
    const { from, to } = view.state.selection.main;
    let at = 0;
    for (let i = 0; i < found.length && !at; i += 2) if (found[i] === from && found[i + 1] === to) at = i / 2 + 1;
    count.textContent = !query.search ? '' : bad ? 'Not a working pattern' : !total ? (counted ? 'No matches' : 'Searching…')
      : `${at ? `${at} of ` : ''}${total.toLocaleString()}${!counted || found.length >= MOST ? '+' : ''}${at ? '' : total === 1 ? ' match' : ' matches'}`;
    find.classList.toggle('none', bad || (!!query.search && counted && !total));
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
    el('div', { className: 'group' }, find, count),
    el('div', { className: 'group' }, button('Previous', 'Shift+Enter', () => findPrevious(view)), button('Next', 'Enter', () => findNext(view))),
    el('div', { className: 'group' }, matchCase, whole, regexp),
    el('div', { className: 'group' }, swap, button('Replace', 'Enter', () => replaceNext(view)), button('Replace all', '', () => replaceAll(view))),
    close);
  dom.addEventListener('keydown', e => {
    if (runScopeHandlers(view, e, 'search-panel')) return e.preventDefault();
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target === find) { e.preventDefault(); (e.shiftKey ? findPrevious : findNext)(view); }
    if (e.target === swap) { e.preventDefault(); replaceNext(view); }
  });
  show();
  return {
    dom,
    mount: () => find.select(),
    update(u) {
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(setSearchQuery) && !e.value.eq(query)) { query = e.value; show(); }
      if (u.selectionSet && !u.docChanged) label();
      if (u.docChanged) { round++; clearTimeout(timer); timer = setTimeout(recount, 200); }
    },
    destroy: () => { round++; clearTimeout(timer); },
  };
}
