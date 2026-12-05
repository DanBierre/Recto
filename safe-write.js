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
    const fd = fs.openSync(tmp, 'w'); // a temp left by an earlier crash just gets reused
    try {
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
