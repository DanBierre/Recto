// Text encodings Recto reads and writes: UTF-8 (with or without BOM), UTF-16 LE/BE, Windows-1252, and the
// two older Japanese ones, Shift-JIS and EUC-JP.
// Plain CommonJS with nothing from Electron in it.

// Bytes 0x80–0x9F in Windows-1252. The rest of 0x00–0xFF matches Latin-1.
const CP1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8DŽ\x8F\x90‘’“”•–—˜™š›œ\x9DžŸ';

const LABELS = { utf8: 'UTF-8', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', cp1252: 'Windows-1252', sjis: 'Shift-JIS', eucjp: 'EUC-JP' };
const WEB = { sjis: 'shift_jis', eucjp: 'euc-jp' }; // the names TextDecoder knows them by

const swapped = buf => Buffer.from(buf.subarray(0, buf.length & ~1)).swap16();
const strict = (buf, name) => { try { return new TextDecoder(name, { fatal: true }).decode(buf); } catch { return null; } };
const utf8Bom = buf => buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;

// UTF-16 with no marker at the start: every second byte of plain Latin text is zero.
function bareUtf16(buf) {
  const n = Math.min(buf.length, 8000) & ~1;
  if (!n || buf.length % 2) return null;
  let even = 0, odd = 0;
  for (let i = 0; i < n; i += 2) { if (!buf[i]) even++; if (!buf[i + 1]) odd++; }
  const half = n / 2;
  const encoding = odd > half * 0.4 && even < half * 0.05 ? 'utf16le' : even > half * 0.4 && odd < half * 0.05 ? 'utf16be' : null;
  if (!encoding) return null;
  const content = (encoding === 'utf16le' ? buf : swapped(buf)).toString('utf16le');
  return /[\0-\x08\x0e-\x1a]/.test(content) ? null : { content, encoding, bom: false };
}

// Is this really Japanese, or Western text whose accents and curly quotes happen to pair up into kanji?
// Real Japanese has kana in it, or at the very least an everyday kanji. French accents only ever pair up into rare
// ones, and curly quotes make lone kanji stuck to a letter.
function looksJapanese(text) {
  const other = text.match(/[^\x00-\x7f]/g);
  if (!other) return false;
  const kana = text.match(/[\u3041-\u3096\u30a1-\u30fa]/g)?.length || 0;
  if (kana >= other.length * 0.1) return true;
  if (!other.every(c => /[\u3000-\u303f\u4e00-\u9fff\uff01-\uff5e\uffe5]/.test(c)) || !other.some(everyday)) return false;
  return !/[a-z][^\x00-\x7f]+[a-z]|[a-z][^\x00-\x7f](?![^\x00-\x7f])|(?<![^\x00-\x7f])[^\x00-\x7f][a-z]/i.test(text);
}
// The standard's first level: about 3,000 kanji in daily use.
const everyday = c => { const lead = table('sjis').get(c)?.[0]; return lead >= 0x88 && lead <= 0x97; };

const wide = (buf, as) => (as === 'utf16le' ? buf : swapped(buf)).toString('utf16le');
const mostlyKana = s => (s.match(/[\u3040-\u30ff]/g) || []).length * 2 > s.length;

// Returns { content, encoding, bom } or { binary: true }. `as` is the encoding this file was last read or saved in:
// it settles anything a guess could get wrong, but gives way when the file has clearly become UTF-8 since.
// With `exact`, the person just picked it, so it's used whatever the bytes say.
function decode(buf, as, exact = false) {
  if (as && !exact) {
    const now = buf[0] === 0xff || buf[0] === 0xfe ? '' : buf.includes(0) ? null : strict(buf, 'utf-8');
    if (utf8Bom(buf) || (now && /[^\0-\x7f]/.test(now))) as = undefined;
    // Plain letters read as UTF-16 are rare kanji and nonsense. Only a page of kana can pass for both.
    else if (now && as.startsWith('utf16') && !mostlyKana(wide(buf, as))) as = undefined;
    else if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) as = undefined;
  }
  if (as === 'utf16le' || as === 'utf16be') {
    const text = wide(buf, as);
    return { content: text.replace(/^\ufeff/, ''), encoding: as, bom: text[0] === '\ufeff' };
  }
  if (as) return { content: new TextDecoder(WEB[as] || (as === 'cp1252' ? 'windows-1252' : 'utf-8')).decode(buf), encoding: as, bom: as === 'utf8' && utf8Bom(buf) };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { content: buf.subarray(2).toString('utf16le'), encoding: 'utf16le', bom: true };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { content: swapped(buf.subarray(2)).toString('utf16le'), encoding: 'utf16be', bom: true };
  if (buf.subarray(0, 8000).includes(0)) return bareUtf16(buf) || { binary: true };
  // TextDecoder drops the BOM by default, so check the bytes.
  const utf8 = strict(buf, 'utf-8');
  if (utf8 !== null) return { content: utf8, encoding: 'utf8', bom: utf8Bom(buf) };
  for (const encoding of ['sjis', 'eucjp']) {
    const content = strict(buf, WEB[encoding]);
    if (content !== null && looksJapanese(content)) return { content, encoding, bom: false };
  }
  // Not valid UTF-8: most likely an old Windows (Notepad, Excel CSV) file.
  return { content: new TextDecoder('windows-1252').decode(buf), encoding: 'cp1252', bom: false };
}

// Node can read Shift-JIS and EUC-JP but not write them, so turn its own reader inside out, once, on first use.
const tables = {};
function table(encoding) {
  if (tables[encoding]) return tables[encoding];
  const map = new Map(), td = new TextDecoder(WEB[encoding], { fatal: true });
  const add = (...bytes) => {
    let c;
    try { c = td.decode(Uint8Array.from(bytes)); } catch { return; }
    if (c.length === 1 && !map.has(c)) map.set(c, bytes);
  };
  for (let b = 0; b < 0x80; b++) add(b);
  if (encoding === 'sjis') {
    for (let b = 0xa1; b <= 0xdf; b++) add(b);
    const leads = [];
    for (let a = 0x81; a <= 0xfc; a++) if (a <= 0x9f || a >= 0xe0) leads.push(a);
    // 0xED and 0xEE repeat characters that live elsewhere. Windows writes the other copy, so those two go last.
    for (const a of [...leads.filter(l => l !== 0xed && l !== 0xee), 0xed, 0xee]) for (let b = 0x40; b <= 0xfc; b++) if (b !== 0x7f) add(a, b);
  } else {
    for (let b = 0xa1; b <= 0xdf; b++) add(0x8e, b);
    for (let a = 0xa1; a <= 0xfe; a++) for (let b = 0xa1; b <= 0xfe; b++) add(a, b);
    for (let a = 0xa1; a <= 0xfe; a++) for (let b = 0xa1; b <= 0xfe; b++) add(0x8f, a, b);
  }
  return (tables[encoding] = map);
}

// Returns a Buffer, or null when the text has characters the encoding can't hold.
function encode(text, encoding, bom) {
  const mark = bom ? '\ufeff' : '';
  if (encoding === 'utf16le') return Buffer.from(mark + text, 'utf16le');
  if (encoding === 'utf16be') return Buffer.from(mark + text, 'utf16le').swap16();
  if (encoding === 'cp1252') {
    const out = Buffer.alloc(text.length);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) { out[i] = c; continue; }
      const j = CP1252.indexOf(text[i]);
      if (j < 0) return null;
      out[i] = 0x80 + j;
    }
    return out;
  }
  if (WEB[encoding]) {
    const map = table(encoding), out = [];
    for (const ch of text) {
      const bytes = map.get(ch);
      if (!bytes) return null;
      out.push(...bytes);
    }
    return Buffer.from(out);
  }
  return Buffer.from(mark + text, 'utf8');
}

module.exports = { decode, encode, LABELS };
