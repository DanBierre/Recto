// Turning a document into other things: a printable page, a Word file, CSV and JSON.
// No DOM in here, so it also runs straight in Node.
import { Marked } from 'marked';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// &copy; and friends as the characters they stand for. The app's own page knows all two thousand; plain Node knows the basics.
const BASIC = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' };
let box = null;
const unent = s => String(s).replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]*));/gi, (m, dec, hex, name) => {
  if (!name) { const n = dec ? Number(dec) : parseInt(hex, 16); return n && n <= 0x10ffff ? String.fromCodePoint(n) : m; }
  if (BASIC[name]) return BASIC[name];
  if (!globalThis.document) return m;
  box ||= document.createElement('textarea');
  box.innerHTML = m;
  return box.value;
});

// ---------- Markdown, Recto's way ----------
// Tags people really mean as HTML. Anything else in angle brackets, like "Dear <name>", is words, and stays as words.
const TAGS = new Set('a abbr b blockquote br cite code dd del details div dl dt em figcaption figure font h1 h2 h3 h4 h5 h6 hr i iframe img input ins kbd li mark ol p picture pre q rp rt ruby s samp script section small source span strike strong style sub summary sup table tbody td tfoot th thead tr tt u ul var video wbr'.split(' '));
const TAG = /<!--[\s\S]*?(?:-->|$)|<\/?([a-z][\w-]*)\b[^>]*>/gi;
const escapeUnknown = html => html.replace(TAG, (m, name) => (!name || TAGS.has(name.toLowerCase()) ? m : esc(m)));
// The words inside a piece of HTML: real tags and comments go, everything else stays.
const htmlWords = html => unent(html.replace(/<br\b[^>]*>/gi, '\n').replace(TAG, (m, name) => (!name || TAGS.has(name.toLowerCase()) ? '' : m)));

// Furigana, written the way Aozora Bunko does: 漢字《かんじ》, or ｜any words《reading》 to say where it starts.
// Without the ｜ the reading has to be kana, so Chinese titles in 《》 are left alone.
const KANJI = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff々〆ヶ';
const RUBY = `(?:｜([^｜《》\\n]+)《([^《》\\n]+)》|([${KANJI}]+)《([\\u3041-\\u30ff\\s]+)》)`;
const RUBY_ALL = new RegExp(RUBY, 'g'), RUBY_HERE = new RegExp('^' + RUBY), RUBY_NEXT = new RegExp(RUBY);
const rubyTag = (base, reading) => `<ruby>${base}<rp>(</rp><rt>${reading}</rt><rp>)</rp></ruby>`;
export const rubyHtml = escaped => escaped.replace(RUBY_ALL, (_, a, b, c, d) => rubyTag(a ?? c, b ?? d));

const remote = src => /^(https?:)?\/\//i.test(src);
let webPictures = true;
const marked = new Marked({
  gfm: true,
  extensions: [{
    name: 'ruby', level: 'inline',
    start: src => { const m = RUBY_NEXT.exec(src); return m ? m.index : undefined; },
    tokenizer(src) {
      const m = RUBY_HERE.exec(src);
      if (m) return { type: 'ruby', raw: m[0], base: m[1] ?? m[3], reading: m[2] ?? m[4] };
    },
    renderer: t => rubyTag(esc(t.base), esc(t.reading)),
  }],
  renderer: {
    html: ({ text }) => escapeUnknown(text),
    // Slanting kanji and kana looks broken. Japanese marks emphasis with a dot beside each character.
    em({ tokens, text }) { return `<em${/[\u3040-\u30ff\u4e00-\u9fff]/.test(text) ? ' class="ja"' : ''}>${this.parser.parseInline(tokens)}</em>`; },
    // Marked, so Preview can tell the note's own tick boxes from any typed as HTML.
    checkbox({ checked }) { return `<input class="task" type="checkbox" disabled${checked ? ' checked' : ''}> `; },
    image({ href, text }) {
      if (webPictures || !remote(href)) return false; // marked's own <img>
      let host = href;
      try { host = new URL(href, 'https://x').host; } catch {}
      return `<span class="web-picture">Picture from ${esc(host)}${text ? `: ${esc(text)}` : ''}</span>`;
    },
  },
});
// Pictures and links that start from the note's own folder, pointed there from somewhere else.
const local = href => !!href && !/^([a-z][a-z\d+.-]*:|[\\/#])/i.test(href);
const pointBack = way => t => {
  if ((t.type === 'image' || t.type === 'link') && local(t.href)) t.href = way + t.href;
  else if (t.type === 'html') t.text = t.text.replace(/(<img\b[^>]*?\ssrc=["'])([^"']+)/gi, (m, a, src) => (local(src) ? a + way + src : m));
};
// `web: false` puts a label where a picture from the internet would go. `way` leads from the page's folder to the note's.
export function renderMarkdown(text, { web = true, way = '' } = {}) {
  webPictures = web;
  try { return marked.parse(text, way ? { walkTokens: pointBack(way) } : undefined); } finally { webPictures = true; }
}
// Text as a page body: Markdown rendered, notes with their line breaks kept, code in a fixed-width font.
export const bodyHtml = ({ text, markdown = false, mono = false, web, way }) => (markdown
  ? renderMarkdown(text, { web, way })
  : `<div class="plain${mono ? ' mono' : ''}">${mono ? esc(text) : rubyHtml(esc(text))}</div>`);

// ---------- a printable page (PDF, print, HTML export) ----------
// The bits a page needs wherever it's shown: on paper, in a browser or in the preview.
export const PAGE = `
em.ja{font-style:normal;text-emphasis:filled sesame}
rt{font-size:.5em;font-style:normal;position:relative;top:-.3em}
li:has(>input[type=checkbox]),li:has(>p>input[type=checkbox]){list-style:none}
li>input[type=checkbox],li>p>input[type=checkbox]{margin:0 .5em 0 -1.4em;vertical-align:-.08em}
.plain{white-space:pre-wrap;overflow-wrap:anywhere;margin:0}`;
const PAPER = font => `
body{font:11pt/1.6 ${font};color:#1f1f1f;background:#fff;max-width:680px;margin:0 auto}
h1,h2,h3,h4{font-weight:600;line-height:1.25;margin:1.4em 0 .5em;break-after:avoid}
h1{font-size:22pt;margin-top:0}h2{font-size:16pt}h3{font-size:13pt}
p,ul,ol,table,pre,blockquote{margin:0 0 .8em}
a{color:#2a5db0}
code{font:10pt Consolas,monospace;background:#f2f2ef;padding:1px 4px;border-radius:3px}
pre{background:#f6f6f3;padding:10px 12px;border-radius:4px;white-space:pre-wrap;overflow-wrap:anywhere}
pre code{background:none;padding:0}
blockquote{border-left:3px solid #d0d0cc;padding-left:14px;color:#555}
table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left}
img{max-width:100%}hr{border:0;border-top:1px solid #ccc;margin:1.5em 0}
${PAGE}
.plain.mono{font:10pt/1.5 Consolas,monospace}
@media screen{body{padding:40px 24px}}`;

export function docHtml({ text, markdown = false, mono = false, title = 'Untitled', base = '', way = '', font = '"Segoe UI",system-ui,sans-serif' }) {
  const body = bodyHtml({ text, markdown, mono, way });
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>${base ? `<base href="${esc(base)}">` : ''}<style>${PAPER(font)}</style></head><body>${body}</body></html>`;
}

// ---------- Markdown as plain words ----------
// Where a link goes, in brackets after its words, unless the words already say it.
const address = t => (/^(#|$)/.test(t.href) || t.href.replace(/^mailto:/, '') === t.text ? '' : ` (${t.href})`);

function plainInline(tokens = []) {
  return tokens.map(t => {
    if (t.type === 'br') return '\n';
    if (t.type === 'image') return t.text;
    if (t.type === 'html') return htmlWords(t.text);
    if (t.type === 'checkbox') return t.checked ? '☑ ' : '☐ ';
    if (t.type === 'ruby') return t.raw;
    if (t.type === 'codespan') return t.text; // code means what it says
    if (t.type === 'link') return plainInline(t.tokens) + address(t);
    if (t.tokens) return plainInline(t.tokens);
    return unent(t.text ?? '');
  }).join('');
}

function plainBlocks(tokens, indent = '', gap = '\n\n') {
  const out = [];
  for (const t of tokens) {
    if (t.type === 'space') continue;
    if (t.type === 'list') {
      out.push(t.items.map((it, i) => {
        const mark = t.ordered ? `${(t.start || 1) + i}. ` : '• ';
        const [box, rest] = it.tokens[0]?.type === 'checkbox' ? [plainInline([it.tokens[0]]), it.tokens.slice(1)] : ['', it.tokens];
        return indent + (box || mark) + plainBlocks(rest, indent + '   ', '\n').replace(/^\s+/, '');
      }).join('\n'));
    } else if (t.type === 'code') out.push(t.text);
    else if (t.type === 'table') {
      const row = cells => cells.map(c => plainInline(c.tokens)).join('\t');
      out.push([row(t.header), ...t.rows.map(row)].join('\n'));
    } else if (t.type === 'hr') out.push('—');
    else if (t.type === 'blockquote') out.push(plainBlocks(t.tokens).replace(/^/gm, '  '));
    else if (t.type === 'html') { const w = htmlWords(t.text).trim(); if (w) out.push(w); }
    else out.push(indent + plainInline(t.tokens || [{ text: t.text || '' }]));
  }
  return out.join(gap);
}

export const markdownText = text => plainBlocks(marked.lexer(text)).trim() + '\n';

// ---------- Word (.docx) ----------
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
// Word refuses a file with control characters in it, so a log's colour codes and form feeds are left out.
const xmlEsc = s => String(s).toWellFormed().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function run(text, f = {}) {
  const props = (f.b ? '<w:b/>' : '') + (f.i ? '<w:i/>' : '') + (f.s ? '<w:strike/>' : '')
    + (f.u ? '<w:color w:val="2A5DB0"/><w:u w:val="single"/>' : '')
    + (f.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/>' : '');
  return String(text).split('\n').map((line, n) =>
    `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${n ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`).join('');
}

const decodeURISafe = s => { try { return decodeURI(s); } catch { return s; } };

function runs(tokens = [], f = {}) {
  return tokens.map(t => {
    switch (t.type) {
      case 'strong': return runs(t.tokens, { ...f, b: true });
      case 'em': return runs(t.tokens, { ...f, i: true });
      case 'del': return runs(t.tokens, { ...f, s: true });
      case 'link': {
        const words = runs(t.tokens, { ...f, u: true });
        return /^(#|$)/.test(t.href) ? words : `<w:fldSimple w:instr=" HYPERLINK &quot;${xmlEsc(encodeURI(decodeURISafe(t.href))).replace(/"/g, '%22')}&quot; ">${words}</w:fldSimple>`;
      }
      case 'checkbox': return run(t.checked ? '☑ ' : '☐ ', f);
      case 'ruby': return `<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="distributeSpace"/><w:hps w:val="11"/><w:hpsRaise w:val="20"/><w:hpsBaseText w:val="22"/><w:lid w:val="ja-JP"/></w:rubyPr><w:rt><w:r><w:rPr><w:sz w:val="11"/></w:rPr><w:t>${xmlEsc(t.reading)}</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>${xmlEsc(t.base)}</w:t></w:r></w:rubyBase></w:ruby></w:r>`;
      case 'codespan': return run(t.text, { ...f, code: true });
      case 'br': return '<w:r><w:br/></w:r>';
      case 'image': return run(`[${t.text || 'image'}]`, f);
      case 'html': return run(htmlWords(t.text), f);
      default: return t.tokens ? runs(t.tokens, f) : run(unent(t.text ?? t.raw ?? ''), f);
    }
  }).join('');
}

const para = (body, { style, indent, border } = {}) => {
  const pPr = (style ? `<w:pStyle w:val="${style}"/>` : '')
    + (border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr>' : '')
    + (indent ? `<w:ind w:left="${indent}" w:hanging="300"/>` : '');
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${body}</w:p>`;
};

function table(t) {
  const cols = t.header.length;
  const width = Math.floor(9000 / Math.max(cols, 1));
  const cell = (c, head) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${para(runs(c.tokens, { b: head }))}</w:tc>`;
  const row = (cells, head) => `<w:tr>${cells.map(c => cell(c, head)).join('')}</w:tr>`;
  const b = side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b).join('')}</w:tblBorders></w:tblPr>`
    + `<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(cols)}</w:tblGrid>${row(t.header, true)}${t.rows.map(r => row(r, false)).join('')}</w:tbl>`;
}

// Limit: lists are "• " / "1. " text with an indent, not real Word numbering (numbering.xml). Fine to read and print.
function blocks(tokens, { quote = false, level = 0 } = {}) {
  const out = [];
  for (const t of tokens) {
    switch (t.type) {
      case 'space': break;
      case 'html': { const w = htmlWords(t.text).trim(); if (w) out.push(para(run(w))); break; }
      case 'heading': out.push(para(runs(t.tokens), { style: `Heading${Math.min(t.depth, 4)}` })); break;
      case 'code': out.push(...t.text.split('\n').map(l => para(run(l), { style: 'Code' }))); break;
      case 'blockquote': out.push(blocks(t.tokens, { quote: true, level })); break;
      case 'hr': out.push(para('', { border: true })); break;
      case 'table': out.push(table(t), para('')); break;
      case 'list':
        t.items.forEach((it, i) => {
          const mark = t.ordered ? `${(t.start || 1) + i}.\t` : '•\t';
          let first = true, box = '';
          for (const c of it.tokens) {
            if (c.type === 'checkbox') { box = runs([c]); continue; }
            if (c.type === 'list') { out.push(blocks([c], { quote, level: level + 1 })); continue; }
            if (c.type === 'space') continue;
            const mine = { indent: 360 + level * 360 + 300 };
            if (['table', 'code', 'blockquote', 'html', 'hr'].includes(c.type)) {
              if (first) out.push(para(box || run(mark), mine));
              first = false;
              out.push(blocks([c], { quote, level: level + 1 }));
              continue;
            }
            out.push(para((first ? box || run(mark) : '') + runs(c.tokens || [{ text: c.text || '' }]), mine));
            first = false;
          }
        });
        break;
      default: out.push(para(runs(t.tokens || [{ text: t.text || '' }]), { style: quote ? 'Quote' : undefined }));
    }
  }
  return out.join('');
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
${[[1, 36], [2, 30], [3, 26], [4, 24]].map(([n, sz]) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`).join('\n')}
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`;

// Plain text with its furigana kept.
function plainRuns(text) {
  let out = '', at = 0;
  for (const m of text.matchAll(RUBY_ALL)) {
    out += run(text.slice(at, m.index)) + runs([{ type: 'ruby', base: m[1] ?? m[3], reading: m[2] ?? m[4] }]);
    at = m.index + m[0].length;
  }
  return out + run(text.slice(at));
}

export function docxParts(text, markdown = false) {
  const body = markdown
    ? blocks(marked.lexer(text))
    : text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map(chunk => para(plainRuns(chunk))).join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${body}<w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', STYLES],
    ['word/document.xml', doc],
  ];
}

// ---------- CSV and JSON ----------
export function parseCsv(text, sep = ',') {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export const toCsv = (rows, sep = ',') => rows.map(r => r.map(v => {
  const s = v == null ? '' : String(v);
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(sep)).join('\r\n') + '\r\n';

export function csvToJson(text, sep = ',') {
  const [head = [], ...rest] = parseCsv(text, sep);
  const full = rest.filter(r => r.some(v => v !== ''));
  // Every column needs a name of its own, or the last one with that name would swallow the others.
  const names = [], width = Math.max(head.length, ...full.map(r => r.length));
  for (let i = 0; i < width; i++) {
    const want = head[i] || `column ${i + 1}`;
    let name = want;
    for (let n = 2; names.includes(name); n++) name = `${want} ${n}`;
    names.push(name);
  }
  return JSON.stringify(full.map(r => Object.fromEntries(names.map((h, i) => [h, r[i] ?? '']))), null, 2) + '\n';
}

export function jsonToCsv(text, sep = ',') {
  // Numbers keep the digits they were written with: 12345678901234567890 doesn't fit a JavaScript number.
  let data = JSON.parse(text, (_k, v, c) => (typeof v === 'number' && c?.source !== undefined && String(v) !== c.source ? JSON.rawJSON(c.source) : v));
  const cell = v => (JSON.isRawJSON(v) ? v.rawJSON : v && typeof v === 'object' ? JSON.stringify(v) : v);
  if (!Array.isArray(data)) data = [data];
  if (data.every(Array.isArray)) return toCsv(data.map(r => r.map(cell)), sep);
  const keys = [...new Set(data.flatMap(o => (o && typeof o === 'object' ? Object.keys(o) : [])))];
  return toCsv([keys, ...data.map(o => keys.map(k => cell(o?.[k])))], sep);
}

// Lay JSON out again (indent 2) or squash it (indent 0). Only the spacing changes: every number, key and escape
// stays exactly as it was written. JSON.parse runs first, for its error message.
export function formatJson(text, indent) {
  JSON.parse(text);
  const parts = [];
  const plain = /[{}[\],:]|[^\s{}[\],:"]+|"/g;
  for (let m; (m = plain.exec(text));) {
    if (m[0] !== '"') { parts.push(m[0]); continue; }
    let end = m.index + 1; // strings are walked, not matched: one pattern can't hold several MB of picture data
    while (text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
    parts.push(text.slice(m.index, ++end));
    plain.lastIndex = end;
  }
  let out = '', depth = 0;
  const line = () => (indent ? '\n' + ' '.repeat(indent * depth) : '');
  parts.forEach((p, i) => {
    if (p === '{' || p === '[') {
      const empty = parts[i + 1] === '}' || parts[i + 1] === ']';
      if (!empty) depth++;
      out += p + (empty ? '' : line());
    } else if (p === '}' || p === ']') {
      const empty = parts[i - 1] === '{' || parts[i - 1] === '[';
      if (!empty) depth--;
      out += (empty ? '' : line()) + p;
    } else if (p === ',') out += p + line();
    else if (p === ':') out += indent ? ': ' : ':';
    else out += p;
  });
  return out;
}
