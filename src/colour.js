// Any paper and any ink, and everything else worked out from them so the words always read.
const HEX = /^#[0-9a-f]{6}$/i;
export const isColour = c => typeof c === 'string' && HEX.test(c);
const parts = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const hex = p => '#' + p.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

export function luminance(c) {
  const [r, g, b] = parts(c).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export function mix(a, b, t) {
  const p = parts(a), q = parts(b);
  return hex(p.map((v, i) => v + (q[i] - v) * t));
}

// Black words or white ones, whichever stands out more on this paper.
export const isDarkPaper = paper => contrast(paper, '#ffffff') > contrast(paper, '#000000');
const pole = paper => (isDarkPaper(paper) ? '#ffffff' : '#000000');

// Move a colour towards black or white, only as far as it takes to read on every page given.
export function readable(colour, pages, want = 4.5) {
  pages = [pages].flat();
  const reads = c => pages.every(p => contrast(c, p) >= want);
  if (reads(colour)) return colour;
  const end = pole(pages[0]);
  for (let t = 0.02; t < 1; t += 0.02) {
    const c = mix(colour, end, t);
    if (reads(c)) return c;
  }
  return end;
}

const SYNTAX = {
  light: { string: '#3a6b45', number: '#843a6a', function: '#2d5878', type: '#6b4a86' },
  dark: { string: '#a5c9a0', number: '#dba3c6', function: '#a9c4d8', type: '#c4aedb' },
};

// Every colour the app uses, from one paper and one ink. No ink means the words' own black or white.
export function palette(paper, ink) {
  const end = pole(paper), dark = isDarkPaper(paper), syn = SYNTAX[dark ? 'dark' : 'light'];
  const shaded = mix(paper, '#000000', dark ? 0.18 : 0.035);
  const left = contrast(shaded, end) < 4.6 ? paper : shaded; // a mid grey has no contrast to spare
  const pages = [paper, left];
  const towards = want => readable(paper, pages, want);
  const text = towards(15);
  const accent = isColour(ink) ? readable(ink, pages) : text;
  const out = {
    page: paper,
    surface: mix(paper, dark ? '#ffffff' : end, dark ? 0.025 : 0.012),
    'surface-2': mix(paper, end, 0.05),
    left,
    line: mix(paper, end, 0.12),
    'line-strong': mix(paper, end, 0.26),
    text,
    'text-2': towards(8),
    'text-3': towards(5.8),
    'text-4': mix(paper, end, 0.36),
    ink: accent,
    'syn-keyword': accent,
    'syn-property': towards(9),
    'syn-comment': towards(5.8),
  };
  for (const [k, c] of Object.entries(syn)) out[`syn-${k}`] = readable(c, pages);
  out.pine = out['syn-string']; // added lines, and the warnings: the same green and plum as the code
  out.danger = out['syn-number'];
  return out;
}

// Dress a page in someone's own paper and ink. With neither picked, the stylesheet's colours stand.
export function ownColours(root, { paper, ink }) {
  const names = Object.keys(palette('#ffffff', ''));
  for (const n of names) root.style.removeProperty('--' + n);
  if (!isColour(paper) && !isColour(ink)) return;
  const page = isColour(paper) ? paper : getComputedStyle(root).getPropertyValue('--page').trim();
  const p = palette(page, ink);
  // Only an ink of your own: the rest of the set stays as it is.
  for (const n of isColour(paper) ? names : ['ink', 'syn-keyword']) root.style.setProperty('--' + n, p[n]);
}
