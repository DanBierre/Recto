// Recto main process: window, files, settings and session on disk.
const { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, Menu, session, screen, nativeImage, globalShortcut } = require('electron');
const fs = require('fs');
const path = require('path');
const { decode, encode } = require('./encoding');
const { addVersion, keepOriginal, listVersions, readVersion, historySize, clearHistory } = require('./history.js');
const { writeAtomic } = require('./safe-write');
const { keepDraft, listDrafts, dropDraft } = require('./drafts');
const { zip, docxText } = require('./zip');
const { menuCommands } = require('./winmenu');
const { execFile } = require('child_process');

const userDir = app.getPath('userData');
const settingsFile = path.join(userDir, 'settings.json');
const sessionFile = path.join(userDir, 'session.json');
const histRoot = path.join(userDir, 'history');

// The app used to be called Fude. Bring its settings and unsaved tabs across once.
const oldDir = path.join(app.getPath('appData'), 'Fude');
for (const f of ['settings.json', 'session.json']) {
  const from = path.join(oldDir, f), to = path.join(userDir, f);
  try { if (!fs.existsSync(to) && fs.existsSync(from)) { fs.mkdirSync(userDir, { recursive: true }); fs.copyFileSync(from, to); } } catch {}
}
const IGNORE = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.cache', '__pycache__', '.venv', 'venv', 'out', 'target']);
const MAX_BYTES = 50 * 1024 * 1024;

let win = null;
let pendingFiles = filesFromArgv(process.argv);

// A second Recto hands its files to the first one and leaves.
const first = app.requestSingleInstanceLock();
if (!first) app.quit();
let listening = false; // true once the page has asked for its state, so it can hear 'open-files'

app.on('second-instance', (_e, argv, cwd) => {
  const files = filesFromArgv(argv, cwd);
  // Opening several files from Explorer starts a Recto for each, faster than the first one can get ready. Hold on to them.
  if (!listening) pendingFiles.push(...files);
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (files.length && listening) win.webContents.send('open-files', files);
});

function filesFromArgv(argv, cwd = process.cwd()) {
  // Skip the exe (and "." when run with `electron .`), keep real files. A bare name means the folder it was typed in.
  return argv.slice(1).filter(a => a && !a.startsWith('-') && a !== '.').map(a => path.resolve(cwd, a)).filter(p => fs.existsSync(p));
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  // The session holds unsaved work, so it gets the same crash-safe write as a file of yours.
  writeAtomic(file, Buffer.from(JSON.stringify(data)));
}

// First-paint colours; the renderer sends the real ones from its CSS once it loads.
const START = {
  warm: [{ bg: '#f5f2eb', fg: '#5f5a51' }, { bg: '#151413', fg: '#b0a99d' }],
  cool: [{ bg: '#fbfbfc', fg: '#5d6370' }, { bg: '#111317', fg: '#a3a9b5' }],
  sage: [{ bg: '#f1f3ec', fg: '#59614f' }, { bg: '#121512', fg: '#a2ab9c' }],
  rose: [{ bg: '#f8f1ef', fg: '#6b5a58' }, { bg: '#161218', fg: '#ad9fae' }],
};
const startColours = (dark, tone) => (START[tone] || START.warm)[dark ? 1 : 0];

function createWindow() {
  const settings = readJson(settingsFile, {});
  const b = { ...settings.bounds };
  // A saved position on a monitor that's gone would open the window out of reach.
  if (b.x != null && !screen.getAllDisplays().some(({ workArea: w }) => b.x + 100 > w.x && b.x < w.x + w.width - 100 && b.y >= w.y - 20 && b.y < w.y + w.height - 50)) { delete b.x; delete b.y; }
  const dark = settings.theme === 'dark' || (settings.theme !== 'light' && nativeTheme.shouldUseDarkColors);
  const c = startColours(dark, settings.tone);
  win = new BrowserWindow({
    width: b.width || 1100,
    height: b.height || 760,
    x: b.x, y: b.y,
    minWidth: 420, minHeight: 300,
    show: false,
    backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: c.bg, symbolColor: c.fg, height: 38 },
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      plugins: true, // Chromium's PDF viewer
    },
  });
  if (b.maximized) win.maximize();
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Keep links in Markdown previews out of the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());

  // Right-click: hand the details to the renderer, which draws its own menu.
  win.webContents.on('context-menu', (_e, p) => {
    win.webContents.send('context-menu', {
      x: p.x, y: p.y, editable: p.isEditable, selection: !!p.selectionText,
      word: p.misspelledWord, suggestions: p.dictionarySuggestions.slice(0, 5),
    });
  });

  win.on('close', () => {
    const s = readJson(settingsFile, {});
    s.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    try { writeJson(settingsFile, s); } catch {} // a full disk costs the window's place, nothing more
  });
  win.on('closed', () => { win = null; });
}

Menu.setApplicationMenu(null);
app.whenReady().then(() => {
  if (!first) return;
  stayOffline();
  // NZ English first, falling back to the nearest one Windows has.
  const have = session.defaultSession.availableSpellCheckerLanguages;
  const lang = ['en-NZ', 'en-GB', 'en-AU', 'en-US'].find(l => have.includes(l));
  if (lang) session.defaultSession.setSpellCheckerLanguages([lang]);
  createWindow();
  if (readJson(settingsFile, {}).quickNote !== false) setQuickNote(true);
  startupUpdateCheck();
});
app.on('window-all-closed', () => app.quit());

// Recto's only trip online is the update check, which has a session of its own. A web picture in a Markdown note
// would be a second one, so previews, prints and exports don't fetch them unless the setting says so.
// The same goes for a picture on someone else's file server (file://server/…), which would hand over your Windows sign-in.
let webImages = false;
const servers = new Set(); // file servers you've opened something from
function stayOffline() {
  webImages = readJson(settingsFile, {}).webImages === true;
  session.defaultSession.webRequest.onBeforeRequest((d, done) => {
    let u;
    try { u = new URL(d.url); } catch { return done({}); }
    const web = /^(https?|wss?):$/.test(u.protocol) && !(webImages && d.resourceType === 'image');
    const server = u.protocol === 'file:' && u.host && !servers.has(u.host.toLowerCase());
    done({ cancel: !!(web || server) });
  });
}

// Ctrl+Alt+N opens a new note from any app, but only while Recto is open: nothing stays running after.
const QUICK_NOTE = 'Control+Alt+N';
function quickNote() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send('quick-note');
}
globalThis.__quickNote = quickNote; // so it can be run without pressing the keys
// False when another app already holds the keys.
function setQuickNote(on) {
  if (!on) { globalShortcut.unregister(QUICK_NOTE); return true; }
  return globalShortcut.isRegistered(QUICK_NOTE) || globalShortcut.register(QUICK_NOTE, quickNote);
}
ipcMain.handle('quicknote:set', (_e, on) => setQuickNote(!!on));
ipcMain.handle('quicknote:status', () => globalShortcut.isRegistered(QUICK_NOTE));
app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------- state ----------
// The tabs from last time. Only a missing file means there were none. One that's damaged, or held by another program,
// still has your words in it, so it's copied aside before anything is written over it.
let unread = false; // true while the old one couldn't be read or copied
function setAside() {
  const copy = path.join(userDir, `session-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
  try { fs.copyFileSync(sessionFile, copy); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    unread = false; // it's gone, so there's nothing left to protect
    return null;
  }
  unread = false;
  return copy;
}
async function loadSession() {
  for (let tries = 1; ; tries++) {
    let raw;
    try { raw = fs.readFileSync(sessionFile, 'utf8'); } catch (err) {
      if (err.code === 'ENOENT') return {};
      if (tries < 10) { await new Promise(done => setTimeout(done, 150)); continue; } // a virus scan or a backup: it'll let go
    }
    if (raw !== undefined) try { return { session: JSON.parse(raw) }; } catch {}
    unread = true;
    try { return { lost: setAside() }; } catch { return {}; }
  }
}

ipcMain.handle('state:load', async () => {
  const { session, lost } = await loadSession();
  const files = pendingFiles;
  pendingFiles = [];
  listening = true;
  return {
    settings: readJson(settingsFile, {}),
    session, lost,
    files,
    systemDark: nativeTheme.shouldUseDarkColors,
    version: app.getVersion(),
  };
});

ipcMain.handle('settings:save', (_e, partial) => {
  if ('webImages' in partial) webImages = partial.webImages === true;
  writeJson(settingsFile, { ...readJson(settingsFile, {}), ...partial });
});

// The setup screen's two Windows choices. Only the installed app touches the registry and desktop;
// a dev run (`electron .`) would point them at electron.exe.
ipcMain.handle('setup:shell', async (_e, { menu, desktop }) => {
  if (!app.isPackaged) return false;
  const exe = process.execPath;
  for (const args of menuCommands(exe, menu)) {
    // Deleting a key that isn't there fails, which is fine.
    await new Promise(done => execFile('reg', args, { windowsHide: true }, () => done()));
  }
  const lnk = path.join(app.getPath('desktop'), 'Recto.lnk');
  if (desktop) shell.writeShortcutLink(lnk, 'create', { target: exe, icon: exe, iconIndex: 0 });
  else fs.rmSync(lnk, { force: true });
  return true;
});

ipcMain.on('session:saveSync', (e, session) => {
  try {
    const copy = unread ? setAside() : null;
    writeJson(sessionFile, session);
    e.returnValue = copy || true;
  } catch { e.returnValue = false; }
});

ipcMain.handle('window:theme', (_e, { bg, fg }) => {
  if (!win) return;
  win.setTitleBarOverlay({ color: bg, symbolColor: fg, height: 38 });
  win.setBackgroundColor(bg);
});

ipcMain.handle('edit:action', (_e, name, arg) => {
  const wc = win?.webContents;
  if (!wc) return;
  if (name === 'replace') wc.replaceMisspelling(arg);
  else if (name === 'learn') wc.session.addWordToSpellCheckerDictionary(arg);
  else if (['cut', 'copy', 'paste', 'selectAll'].includes(name)) wc[name]();
});

nativeTheme.on('updated', () => win?.webContents.send('system-theme', nativeTheme.shouldUseDarkColors));

// ---------- files ----------
const IMAGES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);

function readError(err) {
  switch (err.code) {
    case 'ENOENT': return 'File not found.';
    case 'EBUSY': return 'another program is using it.';
    case 'EPERM': case 'EACCES': return "Windows won't let Recto open it.";
    default: return err.message;
  }
}

// `asText` opens a picture that's really text (an .svg you're editing) as text. `encoding` is the one to expect (see decode).
function readFile(p, { asText = false, encoding, exact } = {}) {
  try {
    const host = /^[\\/]{2}([^\\/]+)/.exec(p);
    if (host) servers.add(host[1].toLowerCase());
    const st = fs.statSync(p);
    if (st.isDirectory()) return { path: p, dir: true };
    if (st.size > MAX_BYTES) return { path: p, error: 'That file is over 50 MB, which is too big for Recto.' };
    const ext = path.extname(p).slice(1).toLowerCase();
    if (!asText && IMAGES.has(ext)) return { path: p, view: 'image', mtime: st.mtimeMs };
    if (!asText && ext === 'pdf') return { path: p, view: 'pdf', url: require('url').pathToFileURL(p).href, mtime: st.mtimeMs };
    if (!asText && ext === 'docx') {
      const text = docxText(fs.readFileSync(p));
      return text == null ? { path: p, error: "Couldn't read the text in that Word file." } : { path: p, extracted: text, mtime: st.mtimeMs };
    }
    const r = decode(fs.readFileSync(p), encoding, exact);
    if (r.binary) return { path: p, error: "That looks like a binary file, so Recto won't open it." };
    return { path: p, ...r, mtime: st.mtimeMs };
  } catch (err) {
    // The whole drive or server being away isn't the same as the file being deleted.
    const away = !fs.existsSync(path.parse(p).root);
    return { path: p, away, missing: err.code === 'ENOENT' && !away, error: away ? "its drive isn't connected." : readError(err) };
  }
}

ipcMain.handle('file:read', (_e, p, opts) => readFile(p, opts));

// Plain words for the save errors people actually hit. Anything else keeps the system's own text.
function saveError(err) {
  switch (err.code) {
    case 'EPERM': case 'EACCES': case 'EROFS': return "it's read-only, or Windows won't let Recto change it. Try Save as…";
    case 'EBUSY': return "another program is using it.";
    case 'ENOSPC': return 'the disk is full.';
    case 'ENOENT': return "its folder isn't there any more. Try Save as…";
    default: return err.message;
  }
}

// Paste an image into a note: save it as PNG in <note folder>/images, never over an existing file.
ipcMain.handle('image:save', (_e, notePath, bytes, name) => {
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) return { ok: false, error: "That image couldn't be read" };
    const dir = path.join(path.dirname(notePath), 'images');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(String(name), '.png');
    let file = `${base}.png`;
    for (let i = 2; fs.existsSync(path.join(dir, file)); i++) file = `${base}-${i}.png`;
    fs.writeFileSync(path.join(dir, file), img.toPNG(), { flag: 'wx' });
    return { ok: true, rel: 'images/' + encodeURIComponent(file).replace(/[()]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()) };
  } catch (err) {
    return { ok: false, error: `Couldn't save the image: ${err.message}` };
  }
});

// `expect` is the file's time when Recto last read or wrote it. If that has moved on, another program has saved since:
// say so and write nothing.
ipcMain.handle('file:write', (_e, p, content, encoding, bom, expect, was) => {
  try {
    if (expect) {
      let now = null;
      try { now = fs.statSync(p).mtimeMs; } catch {}
      if (now !== null && now !== expect) return { ok: false, conflict: true };
    }
    let buf = encode(content, encoding, bom);
    // Text that Windows-1252 can't hold gets saved as UTF-8 rather than lost.
    if (!buf) { encoding = 'utf8'; bom = false; buf = encode(content, encoding, bom); }
    const keep = readJson(settingsFile, {}).history !== false;
    if (keep) keepOriginal(histRoot, p, was); // what's on disk now, before we replace it
    writeAtomic(p, buf);
    // Keep a copy for local history after the save returns; never fail or slow the save.
    setImmediate(() => { try { if (keep) addVersion(histRoot, p, content); } catch {} });
    return { ok: true, mtime: fs.statSync(p).mtimeMs, encoding, bom };
  } catch (err) {
    return { ok: false, error: saveError(err) };
  }
});

ipcMain.handle('history:list', (_e, p) => listVersions(histRoot, p));
ipcMain.handle('history:read', (_e, p, file) => readVersion(histRoot, p, file));
ipcMain.handle('history:size', () => historySize(histRoot));
ipcMain.handle('history:clear', () => clearHistory(histRoot));
ipcMain.handle('drafts:keep', (_e, draft) => { try { return keepDraft(histRoot, draft); } catch { return null; } });
ipcMain.handle('drafts:list', () => listDrafts(histRoot));
ipcMain.handle('drafts:drop', (_e, id) => dropDraft(histRoot, id));

ipcMain.handle('file:open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('file:save-dialog', async (_e, defaultPath, filters) => {
  const r = await dialog.showSaveDialog(win, { defaultPath, filters });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('folder:open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('folder:list', (_e, dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => !d.name.startsWith('.') || d.name === '.gitignore' || d.name === '.env')
      .map(d => ({ name: d.name, path: path.join(dir, d.name), dir: d.isDirectory() }))
      .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  } catch { return []; }
});

function listFiles(root) {
  // Limit: plain recursive walk capped at 20k files; swap for a watcher-backed index if huge repos feel slow.
  const out = [];
  const walk = dir => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      if (out.length >= 20000) return;
      if (IGNORE.has(d.name) || (d.name.startsWith('.') && d.isDirectory())) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) walk(full); else out.push(full);
    }
  };
  walk(root);
  return out;
}

ipcMain.handle('folder:files', (_e, root) => listFiles(root));

// Tell the page when files come and go in the open folder, so the sidebar and Go to file keep up.
let folderWatch = null, folderTimer = 0;
ipcMain.handle('folder:watch', (_e, root) => {
  folderWatch?.close();
  folderWatch = null;
  clearTimeout(folderTimer);
  if (!root) return;
  try {
    folderWatch = fs.watch(root, { recursive: true }, (type, name) => {
      if (type !== 'rename' || String(name).split(/[\\/]/).some(part => IGNORE.has(part))) return;
      clearTimeout(folderTimer);
      folderTimer = setTimeout(() => win?.webContents.send('folder:changed'), 400);
    });
    folderWatch.on('error', () => {}); // an unplugged drive: the sidebar just stops updating
  } catch {}
});

// Find in files. A newer search makes the older one give up.
let searchId = 0;
ipcMain.handle('folder:search', (_e, root, query) => searchFiles(listFiles(root), query));
ipcMain.handle('files:search', (_e, paths, query) => searchFiles(paths, query));
async function searchFiles(files, query) {
  const id = ++searchId;
  // Smart case: an all lower case query ignores case.
  const fold = query === query.toLowerCase();
  const out = [];
  for (const f of files) {
    if (id !== searchId) return null;
    let buf;
    try {
      const st = await fs.promises.stat(f);
      if (st.size > 2 * 1024 * 1024) continue;
      buf = await fs.promises.readFile(f);
    } catch { continue; }
    const r = decode(buf);
    if (r.binary) continue;
    const lines = r.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const col = (fold ? lines[i].toLowerCase() : lines[i]).indexOf(query);
      if (col < 0) continue;
      out.push({ path: f, line: i + 1, col, text: lines[i].slice(0, 300) });
      if (out.length >= 300) return out;
    }
  }
  return out;
}

ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));

// ---------- updates: check at start (unless switched off), download quietly, install when Recto closes ----------
let updater = null;
function getUpdater() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater; // loaded on first use so a normal start doesn't pay for it
  updater.logger = null;
  updater.on('update-downloaded', info => win?.webContents.send('update:ready', info.version));
  return updater;
}
ipcMain.handle('update:check', async () => {
  if (!app.isPackaged) return { error: 'Updates only work in the installed app.' };
  try {
    const r = await getUpdater().checkForUpdates(); // a newer version starts downloading by itself
    if (!r) return { error: "Couldn't check for updates." };
    r.downloadPromise?.catch(() => win?.webContents.send('update:failed')); // a manual check owes you an answer
    return { current: app.getVersion(), latest: r.updateInfo.version, newer: r.isUpdateAvailable };
  } catch (err) {
    const offline = /net::|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN/.test(`${err?.code} ${err?.message}`);
    return { error: offline ? "Couldn't reach GitHub. Are you online?" : "Couldn't check for updates." };
  }
});
function startupUpdateCheck() {
  if (!app.isPackaged || readJson(settingsFile, {}).autoUpdate === false) return;
  setTimeout(() => getUpdater().checkForUpdates().then(r => r?.downloadPromise).catch(() => {}), 10000); // offline or any error: say nothing
}

// ---------- watch open files for outside changes ----------
const watched = new Map();
ipcMain.handle('file:watch', (_e, paths) => {
  const want = new Set(paths);
  for (const [p] of watched) if (!want.has(p)) { fs.unwatchFile(p); watched.delete(p); }
  for (const p of want) {
    if (watched.has(p)) continue;
    // Limit: 1 s stat polling per open file; fine for tens of tabs, use fs.watch on folders if it ever matters.
    const fn = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) win?.webContents.send('file:changed', p); };
    fs.watchFile(p, { interval: 1000 }, fn);
    watched.set(p, fn);
  }
});

// ---------- print and export ----------
// Lay the page out in a hidden window, then print it or save it as a PDF.
async function htmlWindow(html) {
  const tmp = path.join(app.getPath('temp'), `recto-print-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, html);
  const w = new BrowserWindow({ show: false, parent: win, webPreferences: { javascript: false, sandbox: true } });
  try { await w.loadFile(tmp); } catch (err) { w.destroy(); throw err; } finally { fs.rm(tmp, { force: true }, () => {}); }
  return w;
}

ipcMain.handle('doc:pdf', async (_e, html, p) => {
  let w;
  try {
    w = await htmlWindow(html);
    const pdf = await w.webContents.printToPDF({
      pageSize: 'A4', printBackground: true, margins: { top: 0.8, bottom: 0.9, left: 0.8, right: 0.8 },
      // The page number at the outer foot, where a right-hand page has it.
      displayHeaderFooter: true, headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;padding:0 0.8in;text-align:right;font:8pt Georgia,serif;color:#777"><span class="pageNumber"></span></div>',
    });
    fs.writeFileSync(p, pdf);
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message }; } finally { w?.destroy(); }
});

ipcMain.handle('doc:print', async (_e, html) => {
  let w;
  try { w = await htmlWindow(html); } catch (err) { return { ok: false, error: err.message }; }
  return new Promise(resolve => w.webContents.print({}, (ok, why) => { w.destroy(); resolve({ ok, error: ok ? null : why }); }));
});

ipcMain.handle('doc:zip', (_e, p, parts) => {
  try { fs.writeFileSync(p, zip(parts)); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
});
