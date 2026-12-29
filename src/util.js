// Pure helpers with no DOM or editor imports, so they also run in plain Node.

export function detectEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  return crlf > lf ? '\r\n' : '\n';
}

// True when saving would change the line endings: a mix of CRLF and LF, or any lone CR (old Macs and progress bars).
export function mixedEol(text) {
  return /\r(?!\n)/.test(text) || (/\r\n/.test(text) && /(?<!\r)\n/.test(text));
}

export function basename(p) {
  return p.split(/[\\/]/).pop();
}

export function dirname(p) {
  const parts = p.split(/[\\/]/);
  parts.pop();
  return parts.join('\\');
}

export function relativeTo(root, p) {
  if (root && p.toLowerCase().startsWith(root.toLowerCase())) return p.slice(root.length).replace(/^[\\/]/, '');
  return p;
}

// The relative address of folder `to` for a page saved in folder `from`: '' for the same one, null when there's no way across (another disk).
export function relUrl(from, to) {
  const parts = p => { const [, root, rest] = /^([a-z]:|\\\\[^\\]+\\[^\\]+)?(.*)$/i.exec(p); return [root || '', ...rest.split('\\').filter(Boolean)]; };
  const a = parts(from), b = parts(to);
  let same = 0;
  while (same < a.length && same < b.length && a[same].toLowerCase() === b[same].toLowerCase()) same++;
  if (!same) return null;
  return '../'.repeat(a.length - same) + b.slice(same).map(s => encodeURIComponent(s) + '/').join('');
}

// A font name picked from the list, or one of the three built-in styles.
export const FONTS = {
  serif: "'Sitka Text', Georgia, Cambria, serif",
  sans: "'Segoe UI Variable Text', 'Segoe UI', 'Yu Gothic UI', system-ui, sans-serif",
  mono: 'var(--font-mono)',
};
export const readStack = f => FONTS[f] || (f ? `"${f}", ${FONTS.serif}` : FONTS.serif);

// Sublime-style fuzzy match: every query char must appear in order.
// Scores reward consecutive runs, word starts and matches in the file name.
export function fuzzy(query, text) {
  if (!query) return { score: 0, hits: [] };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const nameStart = Math.max(t.lastIndexOf('\\'), t.lastIndexOf('/')) + 1;
  // Typed as is somewhere? Start there, in the file name or at a word's start if it can, so the lit-up letters are the word you meant.
  const whole = [];
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) whole.push(i);
  const best = whole.find(i => i >= nameStart && (i === nameStart || /[\\/_\-. ]/.test(t[i - 1]))) ?? whole.find(i => i >= nameStart) ?? whole[0] ?? 0;
  let score = 0, ti = best, prev = -2;
  const hits = [];
  for (const ch of q) {
    if (ch === ' ') continue;
    const i = t.indexOf(ch, ti);
    if (i < 0) return null;
    let s = 1;
    if (i === prev + 1) s += 5;
    if (i === 0 || /[\\/_\-. ]/.test(t[i - 1]) || (text[i] >= 'A' && text[i] <= 'Z')) s += 4;
    if (i >= nameStart) s += 2;
    score += s;
    hits.push(i);
    prev = i;
    ti = i + 1;
  }
  return { score: score - t.length * 0.01, hits };
}

// Map a file name to a language key. Keys match src/languages.js.
const EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  json: 'json', jsonc: 'json', webmanifest: 'json',
  html: 'html', htm: 'html', vue: 'html', svelte: 'html', astro: 'html',
  css: 'css', scss: 'css', less: 'css',
  md: 'markdown', markdown: 'markdown', mdx: 'markdown',
  py: 'python', pyw: 'python',
  xml: 'xml', svg: 'xml', xaml: 'xml', csproj: 'xml', plist: 'xml',
  sql: 'sql',
  yml: 'yaml', yaml: 'yaml',
  rs: 'rust',
  c: 'cpp', h: 'cpp', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'java',
  java: 'java', kt: 'java',
  php: 'php',
  sh: 'shell', bash: 'shell', zsh: 'shell',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', properties: 'ini',
  go: 'go', lua: 'lua', rb: 'ruby', swift: 'swift',
  txt: 'text', log: 'text',
};
const NAMES = { dockerfile: 'dockerfile', makefile: 'make', gnumakefile: 'make', '.gitignore': 'ignore', '.dockerignore': 'ignore', '.npmignore': 'ignore', '.env': 'ini', '.bashrc': 'shell' };
const SHEBANG = { sh: 'shell', bash: 'shell', zsh: 'shell', python: 'python', node: 'javascript', ruby: 'ruby', php: 'php', lua: 'lua', pwsh: 'powershell' };

// `text` is the start of the file: a script with no extension is told apart by its #! line.
export function languageFor(name, text = '') {
  if (!name) return 'text';
  const lower = basename(name).toLowerCase();
  if (NAMES[lower]) return NAMES[lower];
  if (lower.startsWith('.env')) return 'ini';
  const ext = lower.includes('.') ? lower.split('.').pop() : '';
  if (EXT[ext]) return EXT[ext];
  const m = !ext && /^#!\s*(?:\S*\/)?(?:env\s+(?:-S\s+)?)?([a-z]+)/i.exec(text.slice(0, 200));
  return (m && SHEBANG[m[1].toLowerCase()]) || 'text';
}

// The extension a new file of this language gets. Names like Makefile have none.
export function defaultExt(lang) {
  if (lang === 'text') return 'txt';
  if (lang === 'markdown') return 'md';
  const keys = Object.keys(EXT).filter(e => EXT[e] === lang);
  return keys.includes(lang) ? lang : keys[0] || 'txt'; // java, not cs
}

// A real extension needs a name in front of it (so .gitignore has none) and no spaces in it.
const EXT_AT_END = /[^\\/.]\.([A-Za-z0-9]{1,8})$/;
const KNOWN_EXT = ext => Object.hasOwn(EXT, ext) || ['csv', 'tsv'].includes(ext);

// A name to offer in Save as, for a tab that has no file yet. It always ends in a type we know,
// so a note whose first line is "Ideas for example.com" lands as a .txt, never a .com program.
export function withExtension(name, lang) {
  const m = EXT_AT_END.exec(name);
  if ((m && KNOWN_EXT(m[1].toLowerCase())) || NAMES[name.toLowerCase()]) return name;
  return name + '.' + defaultExt(lang);
}

const TYPE_LABELS = { txt: 'Text document', md: 'Markdown document', js: 'JavaScript', ts: 'TypeScript', py: 'Python', html: 'Web page', css: 'Stylesheet', json: 'JSON', xml: 'XML', yml: 'YAML', yaml: 'YAML', csv: 'CSV' };

// The "Save as type" list for the save dialog. Electron takes the first type that isn't All files as the
// extension Windows adds to a name typed without one. A file with no extension (Makefile, LICENSE,
// .gitignore) therefore gets All files alone, so saving never renames it to Makefile.txt.
export function saveFilters(name, lang) {
  const all = { name: 'All files', extensions: ['*'] };
  const m = EXT_AT_END.exec(name || '');
  const label = ext => TYPE_LABELS[ext] || ext.toUpperCase() + ' file'; // Windows adds the (*.ext) part itself
  const own = m ? m[1].toLowerCase() : null;
  const exts = [...(own ? [own] : []), ...['txt', 'md'].filter(e => e !== own)];
  const types = exts.map(e => ({ name: label(e), extensions: [e] }));
  return own ? [...types, all] : [all];
}

// Characters as people count them: code points, no line breaks. Handy for Japanese, which has no spaces to count words by.
export function countChars(text) {
  let n = 0;
  for (const ch of text) if (ch !== '\n' && ch !== '\r') n++;
  return n;
}

// Words have a letter or a number in them, so Markdown's marks (#, -, |, ---) don't count.
export function countWords(text) {
  let n = 0;
  for (const m of text.matchAll(/\S+/g)) if (/[\p{L}\p{N}]/u.test(m[0])) n++;
  return n;
}

// What an unsaved note is called: its first line with words on it, without the Markdown marks in front.
export function noteName(lines) {
  for (const line of lines) {
    const t = line.replace(/^[\s#>*+•・-]+(\[[ xX]\]\s*)?/, '').replace(/[*_`]+/g, '').trim();
    if (/[\p{L}\p{N}]/u.test(t)) return t.length > 32 ? t.slice(0, 31).trimEnd() + '…' : t;
  }
  return '';
}

// Enter on a list line in a plain note. Returns the mark for the next line, '' to end the list, or null when it isn't a list.
export function nextListMark(line) {
  const m = /^(\s*)(?:([-*+•]\s+)|(・(?!・)\s*)|(\d{1,3})([.)]\s+))(\[[ xX]\]\s+)?/.exec(line);
  if (!m) return null;
  if (line.length === m[0].length) return '';
  return m[1] + (m[2] || m[3] || Number(m[4]) + 1 + m[5]) + (m[6] ? '[ ] ' : '');
}

// The smallest edit that turns one text into another: skip what's the same at both ends.
export function smallestEdit(a, b) {
  let from = 0, end = 0;
  const max = Math.min(a.length, b.length);
  while (from < max && a[from] === b[from]) from++;
  while (end < max - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) };
}

// Guess the file's indent: tabs or spaces, and how many spaces.
export function detectIndent(text, fallback = { tabs: false, size: 2 }) {
  let tabs = 0, spaces = 0, twos = 0;
  const lines = text.split('\n', 3000);
  for (const line of lines) {
    const m = /^([ \t]+)\S/.exec(line);
    if (!m) continue;
    if (m[1][0] === '\t') { tabs++; continue; }
    // A lone space before "*" is a block-comment line, not real indent.
    if (m[1].length === 1) continue;
    spaces++;
    if (m[1].length % 4 === 2) twos++;
  }
  if (!tabs && !spaces) return fallback;
  if (tabs > spaces) return { tabs: true, size: fallback.size === 2 ? 4 : fallback.size };
  return { tabs: false, size: twos > 0 && twos >= spaces * 0.05 ? 2 : 4 };
}

// Toggle Markdown bold ('**') or italic ('*') around doc[from..to]. Returns one replacement and the new selection.
export function markToggle(doc, from, to, mark) {
  const L = mark.length;
  const has = n => (L === 2 ? n >= 2 : n === 1 || n === 3);
  const run = (i, step) => { let n = 0; while (doc[i + n * step] === '*') n++; return n; };
  const sel = doc.slice(from, to);
  if (has(Math.min(run(from - 1, -1), run(to, 1))))
    return { from: from - L, to: to + L, insert: sel, anchor: from - L, head: to - L };
  const lead = sel.match(/^\**/)[0].length, trail = sel.match(/\**$/)[0].length;
  if (sel.length > 2 * L && has(Math.min(lead, trail))) {
    const insert = sel.slice(L, -L);
    return { from, to, insert, anchor: from, head: from + insert.length };
  }
  return { from, to, insert: mark + sel + mark, anchor: from + L, head: to + L };
}

// 'My note.md' + a date → 'My note-20261206-140309.png'
export function imageName(noteName, date) {
  const p = n => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  return `${noteName.replace(/\.[^.]*$/, '')}-${stamp}.png`;
}

// 3174 → '3.1 KB'
export function sizeLabel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// A saved copy's time: 'Today 14:32', 'Yesterday 09:05', '3 Dec 14:32', '3 Dec 2025 14:32'.
export function whenLabel(time, now = new Date()) {
  const t = new Date(time), p = n => String(n).padStart(2, '0');
  const clock = `${p(t.getHours())}:${p(t.getMinutes())}`;
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 864e5);
  if (days === 0) return `Today ${clock}`;
  if (days === 1) return `Yesterday ${clock}`;
  const month = t.toLocaleString('en-GB', { month: 'short' });
  return `${t.getDate()} ${month}${t.getFullYear() === now.getFullYear() ? '' : ' ' + t.getFullYear()} ${clock}`;
}

const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (time, now) => Math.round((dayStart(now) - dayStart(new Date(time))) / 864e5);

// A short 'when' for a list: '2:14 pm', 'yesterday', 'Thu', '3 Dec', '3 Dec 2025'.
export function agoLabel(time, now = new Date()) {
  if (!time) return '';
  const t = new Date(time), days = daysAgo(time, now);
  if (days <= 0) return `${t.getHours() % 12 || 12}:${String(t.getMinutes()).padStart(2, '0')} ${t.getHours() < 12 ? 'am' : 'pm'}`;
  if (days === 1) return 'yesterday';
  if (days < 7) return t.toLocaleString('en-GB', { weekday: 'short' });
  return `${t.getDate()} ${t.toLocaleString('en-GB', { month: 'short' })}${t.getFullYear() === now.getFullYear() ? '' : ' ' + t.getFullYear()}`;
}

// The heading a file goes under in the list. No time means Recto opened it before it kept them.
export function dayGroup(time, now = new Date()) {
  if (!time) return 'Earlier';
  const days = daysAgo(time, now);
  return days <= 0 ? 'Earlier today' : days === 1 ? 'Yesterday' : days < 7 ? 'This week' : days < 31 ? 'This month' : 'Earlier';
}

// The first words worth showing under a file's name: not its heading, not the line its name came from.
export function firstWords(lines, name = '') {
  for (const line of lines) {
    if (/^\s*#{1,6}\s/.test(line)) continue;
    const t = line.replace(/^[\s>*+•・\-/]+(\[[ xX]\]\s*)?/, '').replace(/[*_`]+/g, '').trim();
    if (!/[\p{L}\p{N}]/u.test(t) || (name && noteName([line]) === name)) continue;
    return t.length > 90 ? t.slice(0, 89).trimEnd() + '…' : t;
  }
  return '';
}

// A long line cut down to the part round the match. Gives the text and where the matches are in it.
export function snippet(text, hits, max = 84) {
  const lead = text.length - text.trimStart().length, first = hits[0][0];
  let from = lead;
  if (first - lead > 30) { const gap = text.indexOf(' ', first - 26); from = gap >= 0 && gap < first ? gap + 1 : first - 26; }
  const body = text.slice(from, from + max).trimEnd(), pre = from > lead ? '…' : '';
  const out = [];
  for (const [a, b] of hits) for (let i = a; i < b; i++) if (i >= from && i < from + body.length) out.push(i - from + pre.length);
  return { text: pre + body + (from + max < text.trimEnd().length ? '…' : ''), hits: out };
}
