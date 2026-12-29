// The little page: a file drawn very small, so you know it by its shape. Only the lines that fit are ever read,
// so a huge file costs the same as a short one.
const PROSE_WIDTH = 58; // letters across a line of a note before it wraps
const CODE_WIDTH = 74;

// One line of the file as the rows it takes up on the page.
function rowsOf(text, code) {
  const t = text.slice(0, 600);
  if (code) return [{ text: t.replace(/\t/g, '  ').slice(0, CODE_WIDTH), size: 1 }];
  const head = /^(#{1,6})\s+(.*)/.exec(t);
  if (head) return [{ text: head[2].slice(0, 36), size: head[1].length === 1 ? 1.7 : 1.2, gap: 0.8 }];
  const out = [];
  let rest = t;
  while (rest.length > PROSE_WIDTH) {
    const cut = rest.lastIndexOf(' ', PROSE_WIDTH), at = cut > 20 ? cut : PROSE_WIDTH;
    out.push({ text: rest.slice(0, at), size: 1 });
    rest = rest.slice(at).trimStart();
  }
  out.push({ text: rest, size: 1 });
  return out;
}
const tall = (rows, step) => rows.reduce((h, r) => h + step * (r.size + (r.gap || 0)), 0);

// Draws `lines` ({ count, at(n) }, from 1) on the canvas. With `seen` ({ from, to }, the lines on screen) the page slides so
// they stay in view, the way a minimap does. Gives back where each line landed, and the band for `seen`.
export function drawPage(canvas, lines, { code = false, seen = null, colour = '#888', font = 'sans-serif' } = {}) {
  const w = canvas.clientWidth || Number(canvas.dataset.w), h = canvas.clientHeight || Number(canvas.dataset.h);
  const dpr = Math.max(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = colour;
  const side = w * 0.09, top = h * 0.07, step = Math.max(2.3, w / 34), room = h - top * 2;
  let first = 1;
  if (seen) {
    // How far down the file you are decides how far down the page the band sits.
    const span = Math.max(1, seen.to - seen.from + 1), p = Math.min(1, (seen.from - 1) / Math.max(1, lines.count - span));
    let band = 0;
    for (let n = seen.from; n <= Math.min(seen.to, lines.count) && band < room; n++) band += tall(rowsOf(lines.at(n), code), step);
    let above = p * Math.max(0, room - band);
    first = seen.from;
    while (first > 1) {
      const up = tall(rowsOf(lines.at(first - 1), code), step);
      if (up > above) break;
      above -= up;
      first--;
    }
  }
  const spots = [];
  let y = top;
  for (let n = first; n <= lines.count && y < h - top; n++) {
    const from = y;
    for (const r of rowsOf(lines.at(n), code)) {
      y += step * (r.gap || 0);
      if (r.text.trim()) {
        g.globalAlpha = r.size > 1 ? 1 : 0.7;
        g.font = `${step * r.size * 0.86}px ${font}`;
        g.fillText(r.text, side, y + step * r.size * 0.8, w - side * 2);
      }
      y += step * r.size;
    }
    spots.push([n, from, y]);
  }
  const on = seen && spots.filter(([n]) => n >= seen.from && n <= seen.to);
  return { spots, band: on?.length ? { top: on[0][1], bottom: Math.min(h, on.at(-1)[2]) } : null };
}

// ---------- the page turn ----------
const still = matchMedia('(prefers-reduced-motion: reduce)');

function copyOf(pane) {
  const ghost = pane.cloneNode(true);
  ghost.classList.add('turn');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  return ghost;
}
// A copy starts scrolled to the top, so put its scrollers where the real ones are.
function place(ghost, pane) {
  pane.parentNode.append(ghost);
  const from = pane.querySelectorAll('.cm-scroller, #viewer'), to = ghost.querySelectorAll('.cm-scroller, #viewer');
  from.forEach((s, i) => { if (to[i]) { to[i].scrollTop = s.scrollTop; to[i].scrollLeft = s.scrollLeft; } });
}

let turning = [];
export function turnPage(pane, forward, change) {
  for (const g of turning.splice(0)) g.remove(); // turned again before the last one landed
  if (still.matches || document.hidden) return change();
  const old = copyOf(pane);
  place(old, pane);
  turning.push(old);
  change();
  const clear = () => { for (const g of turning.splice(0)) g.remove(); };
  if (forward) old.classList.add('next');
  else {
    // Going back, the page you want lands on top of the one you're leaving. Copied once the editor has drawn it.
    requestAnimationFrame(() => {
      if (turning[0] !== old) return;
      const back = copyOf(pane);
      back.classList.add('prev');
      place(back, pane);
      turning.push(back);
    });
  }
  setTimeout(() => { if (turning[0] === old) clear(); }, 420);
}
