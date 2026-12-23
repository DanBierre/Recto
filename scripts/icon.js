// Draw assets/icon.svg (a pen nib on an ink tile) as assets/icon.png and assets/icon.ico. Run: npm run icon
// Each .ico size is drawn on its own rather than shrunk from the big one, so the small ones stay sharp.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const assets = path.join(__dirname, '..', 'assets');
const svg = fs.readFileSync(path.join(assets, 'icon.svg'), 'utf8');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

// Big ones keep a little air around the tile, like other Windows icons. Small ones need every pixel, and a bigger nib.
async function draw(win, size) {
  const tile = size > 48 ? Math.round(size * 0.86) : size;
  const art = svg.replace('<svg ', `<svg width="${tile}" height="${tile}" `).replace('scale(.76)', size <= 24 ? 'scale(.88)' : 'scale(.76)');
  const url = await win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(art)});
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: ${size}, height: ${size} });
    c.getContext('2d').drawImage(img, ${(size - tile) >> 1}, ${(size - tile) >> 1}, ${tile}, ${tile});
    return c.toDataURL('image/png');
  })()`);
  return Buffer.from(url.split(',')[1], 'base64');
}

// An .ico is a short index followed by the pictures, which can be plain PNGs.
function ico(pics) {
  const head = Buffer.alloc(6 + 16 * pics.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pics.length, 4);
  let at = head.length;
  pics.forEach(([size, png], i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = size % 256; // 256 is written as 0
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pics.map(p => p[1])]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false }); // only for its canvas
  await win.loadURL('about:blank');
  fs.writeFileSync(path.join(assets, 'icon.png'), await draw(win, 512));
  const pics = [];
  for (const s of SIZES) pics.push([s, await draw(win, s)]);
  fs.writeFileSync(path.join(assets, 'icon.ico'), ico(pics));
  app.quit();
}).catch(err => { console.error(err); app.exit(1); });
