// A JSON file with your words in it: the tabs from last time, or the quick note.
// Only a missing file means there was nothing. One that's damaged, or held by another program, still has words in it,
// so it's copied aside before anything is written over it.
const fs = require('fs');
const { writeAtomic } = require('./safe-write');

function wordsFile(file) {
  let unread = false; // true while the old one couldn't be read or copied

  function setAside() {
    const copy = file.replace(/\.json$/, '') + `-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    try { fs.copyFileSync(file, copy); } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      unread = false; // it's gone, so there's nothing left to protect
      return null;
    }
    unread = false;
    return copy;
  }

  return {
    // { data }, or { lost: where the copy went } when it couldn't be read, or {} when there's nothing.
    async load() {
      for (let tries = 1; ; tries++) {
        let raw;
        try { raw = fs.readFileSync(file, 'utf8'); } catch (err) {
          if (err.code === 'ENOENT') return {};
          if (tries < 10) { await new Promise(done => setTimeout(done, 150)); continue; } // a virus scan or a backup: it'll let go
        }
        if (raw !== undefined) try { return { data: JSON.parse(raw) }; } catch {}
        unread = true;
        try { return { lost: setAside() }; } catch { return {}; }
      }
    },
    // True, or the place an unreadable old one was copied to. Throws when the disk says no.
    save(data) {
      const copy = unread ? setAside() : null;
      writeAtomic(file, Buffer.from(JSON.stringify(data)));
      return copy || true;
    },
  };
}

module.exports = { wordsFile };
