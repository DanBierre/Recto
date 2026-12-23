// Closed drafts: when a tab is closed with "Don't save", its words are kept here for 30 days.
// They sit inside the history folder, so its size and its Clear button cover them too.
const fs = require('fs');
const path = require('path');

const KEEP_MS = 30 * 864e5;
const MAX = 200;
const MAX_BYTES = 5 * 1024 * 1024;
const ID = /^\d+(-\d+)?\.json$/;

const dirOf = root => path.join(root, 'drafts');
const idsIn = dir => {
  try {
    const nth = f => Number(/-(\d+)/.exec(f)?.[1] || 1); // two in the same millisecond: 123.json, then 123-2.json
    return fs.readdirSync(dir).filter(f => ID.test(f)).sort((a, b) => parseInt(b) - parseInt(a) || nth(b) - nth(a));
  } catch { return []; }
};

// Returns the draft's id, or null when there's nothing worth keeping.
function keepDraft(root, { title = null, lang = 'text', text }, now = Date.now()) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > MAX_BYTES) return null;
  const dir = dirOf(root);
  fs.mkdirSync(dir, { recursive: true });
  let id = `${now}.json`;
  for (let i = 2; fs.existsSync(path.join(dir, id)); i++) id = `${now}-${i}.json`;
  fs.writeFileSync(path.join(dir, id), JSON.stringify({ title, lang, text, time: now }));
  idsIn(dir).forEach((f, i) => {
    if (i >= MAX || now - parseInt(f) > KEEP_MS) try { fs.rmSync(path.join(dir, f), { force: true }); } catch {}
  });
  return id;
}

// Newest first: [{ id, title, lang, text, time }].
function listDrafts(root, now = Date.now()) {
  const dir = dirOf(root), out = [];
  for (const id of idsIn(dir)) {
    if (now - parseInt(id) > KEEP_MS) continue;
    try { out.push({ id, ...JSON.parse(fs.readFileSync(path.join(dir, id), 'utf8')) }); } catch {}
  }
  return out;
}

function dropDraft(root, id) {
  if (ID.test(id)) fs.rmSync(path.join(dirOf(root), id), { force: true });
}

module.exports = { keepDraft, listDrafts, dropDraft, KEEP_MS };
