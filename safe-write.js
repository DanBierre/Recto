// Save without ever leaving a half-written file: write the new bytes beside it, then swap them in.
// A crash, power cut or full disk mid-save then costs you the new save, never the old file.
const fs = require('fs');
const path = require('path');

function writeAtomic(p, buf) {
  let target = p;
  try { target = fs.realpathSync(p); } catch {} // a link: replace the real file, not the link
  // A file with hard links keeps them only if we write in place: a swap would leave the other links on the old text.
  try { if (fs.statSync(target).nlink > 1) { fs.writeFileSync(target, buf); return; } } catch {}
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.recto-tmp`);
  try {
    // Start from a copy, so what Windows keeps with the file (hidden, a download's mark) carries over. Limit: the "created" date doesn't.
    // A temp left by an earlier crash just gets reused.
    let copied = false;
    if (process.platform === 'win32') try {
      fs.accessSync(target, fs.constants.W_OK); // a read-only file's copy would be read-only too, and stuck there
      fs.copyFileSync(target, tmp);
      copied = true;
    } catch {}
    const fd = fs.openSync(tmp, copied ? 'r+' : 'w'); // 'w' is refused on a hidden file
    try {
      fs.ftruncateSync(fd, 0);
      fs.writeFileSync(fd, buf);
      try { fs.fsyncSync(fd); } catch {} // best effort: some virtual drives refuse a flush, and the save should still work
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    // Locked or read-only files can't be swapped. Write in place, as Recto always did, so the error message stays the same.
    if (['EPERM', 'EBUSY', 'EACCES', 'ENAMETOOLONG'].includes(err.code) && fs.existsSync(target)) { fs.writeFileSync(target, buf); return; }
    throw err;
  }
}

module.exports = { writeAtomic };
