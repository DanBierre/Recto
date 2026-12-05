// Local history: a copy of each saved version of a file, kept in the app's own folder.
// One folder per file, named from the lower-cased path so C:\a.md and c:\A.md share one.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_VERSIONS = 30;
const MAX_BYTES = 5 * 1024 * 1024;

const folder = (root, filePath) =>
  path.join(root, crypto.createHash('sha1').update(String(filePath).toLowerCase()).digest('hex'));

function readIndex(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).versions || []; } catch { return []; }
}

function writeIndex(dir, filePath, versions) {
  // Temp file then rename, so a crash mid-write never leaves half an index.
  const file = path.join(dir, 'index.json'), tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ path: filePath, versions }));
  fs.renameSync(tmp, file);
}

function addVersion(root, filePath, text, now = new Date()) {
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_BYTES) return false;
  const dir = folder(root, filePath);
  const versions = readIndex(dir);
  if (versions[0]) {
    try { if (fs.readFileSync(path.join(dir, versions[0].file), 'utf8') === text) return false; } catch {}
  }
  fs.mkdirSync(dir, { recursive: true });
  const file = now.toISOString().replace(/:/g, '-') + '.txt';
  fs.writeFileSync(path.join(dir, file), text);
  versions.unshift({ file, time: now.getTime(), bytes });
  const dropped = versions.splice(MAX_VERSIONS);
  writeIndex(dir, filePath, versions);
  // Index first: a copy that can't be removed (locked by a scan, say) is just left behind, never blocks a save.
  for (const old of dropped) try { fs.rmSync(path.join(dir, old.file), { force: true }); } catch {}
  return true;
}

const listVersions = (root, filePath) => readIndex(folder(root, filePath));

function readVersion(root, filePath, file) {
  const dir = folder(root, filePath);
  if (!readIndex(dir).some(v => v.file === file)) throw new Error('No such version');
  return fs.readFileSync(path.join(dir, file), 'utf8');
}

function historySize(root) {
  let total = 0;
  try {
    for (const f of fs.readdirSync(root, { recursive: true })) {
      const s = fs.statSync(path.join(root, f));
      if (s.isFile()) total += s.size;
    }
  } catch {}
  return total;
}

const clearHistory = root => fs.rmSync(root, { recursive: true, force: true });

module.exports = { addVersion, listVersions, readVersion, historySize, clearHistory, MAX_VERSIONS, MAX_BYTES };
