// Recto main process: window, files, settings and session on disk.
const { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, Menu, session, screen, nativeImage, globalShortcut, Tray, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { decode, encode } = require('./encoding');
const { addVersion, keepOriginal, listVersions, readVersion, historySize, clearHistory } = require('./history.js');
const { writeAtomic } = require('./safe-write');
const { wordsFile } = require('./words-file');
const { keepDraft, listDrafts, dropDraft } = require('./drafts');
const { zip, docxText } = require('./zip');
const { menuCommands } = require('./winmenu');
const matcher = require('./match');
const { execFile } = require('child_process');
const { randomUUID } = require('crypto');

const userDir = app.getPath('userData');
const settingsFile = path.join(userDir, 'settings.json');
const sessionFile = path.join(userDir, 'session.json');
const sessionStore = wordsFile(sessionFile);
const quickStore = wordsFile(path.join(userDir, 'quick.json'));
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
  if (argv.includes('--background') || !app.isReady()) return; // Windows starting it a second time: nothing to show
  showMain();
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
  mono: [{ bg: '#fafafa', fg: '#464646' }, { bg: '#161616', fg: '#b0b0b0' }],
  warm: [{ bg: '#f5f2eb', fg: '#5f5a51' }, { bg: '#151413', fg: '#b0a99d' }],
  sage: [{ bg: '#f1f3ec', fg: '#59614f' }, { bg: '#121512', fg: '#a2ab9c' }],
  rose: [{ bg: '#f8f1ef', fg: '#6b5a58' }, { bg: '#161218', fg: '#ad9fae' }],
};
const ownPaper = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '');
const startColours = (dark, tone, paper) => { const c = (START[tone] || START.mono)[dark ? 1 : 0]; return ownPaper(paper) ? { ...c, bg: paper } : c; };

// Bring Recto's window up, or open one if there's only the icon by the clock.
function showMain() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const BAR = 40; // the window buttons
function createWindow() {
  const settings = readJson(settingsFile, {});
  const b = { ...settings.bounds };
  // A saved position on a monitor that's gone would open the window out of reach.
  if (b.x != null && !screen.getAllDisplays().some(({ workArea: w }) => b.x + 100 > w.x && b.x < w.x + w.width - 100 && b.y >= w.y - 20 && b.y < w.y + w.height - 50)) { delete b.x; delete b.y; }
  const dark = settings.theme === 'dark' || (settings.theme !== 'light' && nativeTheme.shouldUseDarkColors);
  const c = startColours(dark, settings.tone, settings.paper);
  win = new BrowserWindow({
    width: b.width || 1100,
    height: b.height || 760,
    x: b.x, y: b.y,
    minWidth: 420, minHeight: 300,
    show: false,
    backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: c.bg, symbolColor: c.fg, height: BAR },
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
  win.webContents.on('will-prevent-unload', () => { quitting = false; }); // it stayed open to ask about unsaved words
  win.on('focus', handOver);
  win.on('closed', () => {
    win = null;
    listening = takesNotes = false;
    watchFolder(null); // by the clock, Recto shouldn't hold on to your folders and files
    watchFiles([]);
    if (!background) return app.quit(); // the hidden quick note doesn't keep Recto going by itself
    setTimeout(updateQuietly, 3000);
  });
}

Menu.setApplicationMenu(null);
app.whenReady().then(() => {
  if (!first) return;
  stayOffline();
  // NZ English first, falling back to the nearest one Windows has.
  const have = session.defaultSession.availableSpellCheckerLanguages;
  const lang = ['en-NZ', 'en-GB', 'en-AU', 'en-US'].find(l => have.includes(l));
  if (lang) session.defaultSession.setSpellCheckerLanguages([lang]);
  const s = readJson(settingsFile, {});
  // Started by Windows, or by an update that ran while Recto was only an icon: stay out of sight.
  const quiet = process.argv.includes('--background') || process.argv.includes('--updated');
  if (process.argv.includes('--background') && !s.background) return app.quit(); // switched off since
  if (s.background) setBackground(true);
  if (!(quiet && s.background && !pendingFiles.length)) createWindow();
  if (s.quickNote !== false) setQuickNote(true);
  startupUpdateCheck();
});
app.on('window-all-closed', () => { if (!background) app.quit(); });
let quitting = false;
app.on('before-quit', () => { quitting = true; });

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

// ---------- quick note: Ctrl+Alt+N, over any app ----------
// The note being written, and finished ones on their way to a tab. It's on disk until Recto's own session has it.
const QUICK_NOTE = 'Control+Alt+N';
let quick = { text: '', done: [] }, quickLost = null, quickWin = null;
let takesNotes = false; // true once Recto's window has its tabs back and can take more
const quickReady = quickStore.load().then(({ data, lost }) => {
  if (data) quick = { text: String(data.text || ''), done: Array.isArray(data.done) ? data.done : [] };
  quickLost = lost || null;
});
const keepQuick = next => { try { const r = quickStore.save(next); if (r !== true) quickLost = r; quick = next; return true; } catch { return false; } };

function quickLook() {
  const s = readJson(settingsFile, {});
  const dark = s.theme === 'dark' || (s.theme !== 'light' && nativeTheme.shouldUseDarkColors);
  return { dark, tone: s.tone || 'mono', paper: s.paper || '', ink: s.ink || '', font: s.font || 'sans', fontSize: s.fontSize || 17, spellcheck: s.spellcheck !== false };
}

function makeQuick() {
  const { dark, tone, paper } = quickLook();
  quickWin = new BrowserWindow({
    width: 480, height: 300, minWidth: 360, minHeight: 190, show: false,
    frame: false, alwaysOnTop: true, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false,
    title: 'Quick note', icon: path.join(__dirname, 'assets', 'icon.ico'), backgroundColor: startColours(dark, tone, paper).bg,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  const w = quickWin;
  w.loadFile(path.join(__dirname, 'quick.html'));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', e => e.preventDefault()); // a file dropped on it would replace the page
  w.webContents.on('context-menu', (_e, p) => {
    const fix = p.dictionarySuggestions.slice(0, 5).map(label => ({ label, click: () => w.webContents.replaceMisspelling(label) }));
    if (p.misspelledWord) fix.push({ label: `Add "${p.misspelledWord}" to dictionary`, click: () => w.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    Menu.buildFromTemplate([...fix, { role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste' }, { role: 'selectAll' }]).popup({ window: w });
  });
  w.on('close', e => { if (!quitting && (win || background)) { e.preventDefault(); w.webContents.send('quick:tuck'); } }); // Alt+F4 tucks it away too, once it's saved
  w.webContents.on('will-prevent-unload', () => { quitting = false; w.show(); }); // it couldn't be saved, so it stayed
  w.on('hide', () => {
    saveQuickPlace(w);
    setTimeout(updateQuietly, 3000);
  });
  w.on('closed', () => { quickWin = null; });
}

// Where you last left it, if that's on the screen the mouse is on. Otherwise near the top, in the middle.
function placeQuick() {
  const { workArea: a } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const was = readJson(settingsFile, {}).quickPlace || {};
  const width = Math.min(was.width || 480, a.width), height = Math.min(was.height || 300, a.height);
  const inside = was.x >= a.x && was.y >= a.y && was.x + width <= a.x + a.width && was.y + height <= a.y + a.height;
  quickWin.setBounds(inside ? { x: was.x, y: was.y, width, height } : { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + a.height * 0.16), width, height });
}
function saveQuickPlace(w) {
  const s = readJson(settingsFile, {}), b = w.getBounds();
  if (JSON.stringify(s.quickPlace) === JSON.stringify(b)) return;
  try { writeJson(settingsFile, { ...s, quickPlace: b }); } catch {}
}

async function quickNote() {
  await quickReady;
  if (!quickWin) {
    makeQuick();
    await new Promise(done => quickWin.once('ready-to-show', done));
    if (!quickWin) return;
  } else if (quickWin.isVisible()) {
    if (quickWin.isFocused()) { quickWin.webContents.send('quick:tuck'); return; } // the same keys put it away
    return quickWin.focus();
  }
  placeQuick();
  quickWin.webContents.send('quick:show', { look: quickLook(), text: quick.text });
  quickWin.show();
  quickWin.focus();
}
globalThis.__quickNote = quickNote; // so it can be run without pressing the keys

const fromQuick = e => !!quickWin && e.sender === quickWin.webContents;
ipcMain.handle('quick:load', async () => { await quickReady; return { look: quickLook(), text: quick.text, lost: !!quickLost }; });
ipcMain.on('quick:saveSync', (e, text) => { e.returnValue = fromQuick(e) && keepQuick({ ...quick, text: String(text) }); });
ipcMain.handle('quick:save', (e, text) => fromQuick(e) && keepQuick({ ...quick, text: String(text) }));
ipcMain.handle('quick:hide', () => { quickWin?.hide(); });
ipcMain.handle('quick:done', (e, text, how) => {
  if (!fromQuick(e)) return false;
  if (text && !keepQuick({ text: '', done: [...quick.done, { id: randomUUID(), text: String(text) }] })) return false;
  if (how === 'copy') clipboard.writeText(String(text).replace(/\n/g, '\r\n'));
  if (how !== 'new') quickWin.hide();
  if (how === 'open') { frontNote = true; showMain(); }
  handOver();
  return true;
});

// Give Recto's window the finished notes, and the current one too once it's been tucked away.
// They stay in quick.json until the window says its own session has them.
let frontNote = false; // true when you asked to see it, not just keep it
function handOver() {
  if (!win || !takesNotes) return;
  if (quick.text.trim() && !quickWin?.isVisible()) keepQuick({ text: '', done: [...quick.done, { id: randomUUID(), text: quick.text }] });
  if (quick.done.length || frontNote || quickLost) win.webContents.send('quick:notes', quick.done, frontNote, quickLost);
  frontNote = false;
  quickLost = null;
}
ipcMain.handle('quick:ready', async () => { await quickReady; takesNotes = true; handOver(); });
ipcMain.handle('quick:taken', (_e, ids) => keepQuick({ ...quick, done: quick.done.filter(n => !ids.includes(n.id)) }));

// ---------- always ready: an icon by the clock, from when Windows starts ----------
let background = false, tray = null, dailyCheck = 0;
function setBackground(on) {
  background = on;
  clearInterval(dailyCheck);
  if (!on) { tray?.destroy(); tray = null; return; }
  if (!tray) {
    tray = new Tray(path.join(__dirname, 'assets', 'icon.ico'));
    tray.setToolTip('Recto');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Quick note', accelerator: 'Ctrl+Alt+N', registerAccelerator: false, click: quickNote },
      { label: 'Open Recto', click: showMain },
      { type: 'separator' },
      { label: 'Quit Recto', click: () => app.quit() },
    ]));
    tray.on('click', showMain);
  }
  // Ready before you ask, so the note opens at once.
  setTimeout(() => { if (background && !quickWin && readJson(settingsFile, {}).quickNote !== false) makeQuick(); }, 1500);
  dailyCheck = setInterval(startupUpdateCheck, 24 * 60 * 60 * 1000); // it may not be restarted for weeks
}
// False when another app already holds the keys.
function setQuickNote(on) {
  if (!on) { globalShortcut.unregister(QUICK_NOTE); return true; }
  return globalShortcut.isRegistered(QUICK_NOTE) || globalShortcut.register(QUICK_NOTE, quickNote);
}
ipcMain.handle('quicknote:set', (_e, on) => setQuickNote(!!on));
ipcMain.handle('quicknote:status', () => globalShortcut.isRegistered(QUICK_NOTE));
app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------- state ----------
ipcMain.handle('state:load', async () => {
  const { data: session, lost } = await sessionStore.load();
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
  if ('background' in partial) {
    setBackground(partial.background === true);
    // Only when you choose it: doing this at every start would undo switching it off in Windows. A dev run would register electron.exe.
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: background, name: 'Recto', args: ['--background'] });
  }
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

// Windows only lets you choose the app for .txt yourself. This opens its own "How do you want to open this?" box.
ipcMain.handle('setup:txt', () => {
  if (!app.isPackaged) return false;
  const f = path.join(app.getPath('temp'), 'Recto opens text files now.txt');
  fs.writeFileSync(f, "That's it. Double-click a text file and it opens here.\r\n");
  execFile('OpenWith.exe', [f]);
  return true;
});

ipcMain.on('session:saveSync', (e, session) => {
  try { e.returnValue = sessionStore.save(session); } catch { e.returnValue = false; }
});

ipcMain.handle('window:theme', (_e, { bg, fg }) => {
  if (!win) return;
  win.setTitleBarOverlay({ color: bg, symbolColor: fg, height: BAR });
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
function readFile(p, { asText = false, encoding, exact, max = MAX_BYTES } = {}) {
  try {
    const host = /^[\\/]{2}([^\\/]+)/.exec(p);
    if (host) servers.add(host[1].toLowerCase());
    const st = fs.statSync(p);
    if (st.isDirectory()) return { path: p, dir: true };
    if (st.size > max) return { path: p, error: 'That file is over 50 MB, which is too big for Recto.' };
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
ipcMain.handle('folder:watch', (_e, root) => watchFolder(root));
function watchFolder(root) {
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
}

// Find in files. A newer search makes the older one give up.
let searchId = 0;
ipcMain.handle('folder:search', (_e, root, query) => searchFiles(listFiles(root), query));
ipcMain.handle('files:search', (_e, paths, query, loose) => searchFiles(paths, query, loose));
async function searchFiles(files, query, loose) {
  const id = ++searchId;
  const match = matcher(query, loose);
  const out = [];
  for (const f of files) {
    if (id !== searchId) return null;
    if (loose && /^[\\/]{2}/.test(f)) continue; // as you type: a network drive that's away would hold up everything else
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
      const hits = match(lines[i]);
      if (!hits) continue;
      out.push({ path: f, line: i + 1, hits, ...matcher.around(lines[i], hits) });
      if (out.length >= 300) return out;
    }
  }
  return out;
}

// The top of each file, for the list on the left page: its first words and its shape.
ipcMain.handle('files:heads', (_e, paths) => Promise.all(paths.slice(0, 60).map(fileHead)));
async function fileHead(p) {
  if (/^[\\/]{2}/.test(p)) return { path: p }; // a network drive can take seconds to answer
  let h;
  try {
    h = await fs.promises.open(p);
    const st = await h.stat();
    if (!st.isFile()) return { path: p, missing: true };
    let buf = Buffer.alloc(Math.min(st.size, 4000));
    await h.read(buf, 0, buf.length, 0);
    // Stop at a whole line, so half a letter at the cut doesn't throw off the encoding.
    if (st.size > buf.length && buf[0] !== 0xff && buf[0] !== 0xfe) {
      let end = buf.lastIndexOf(10);
      if (end <= 0) { // one long line: step back over the last letter instead
        end = buf.length;
        while (end > buf.length - 3 && (buf[end - 1] & 0xc0) === 0x80) end--;
        if (buf[end - 1] >= 0xc0) end--;
      }
      buf = buf.subarray(0, end);
    }
    const r = decode(buf);
    return { path: p, mtime: st.mtimeMs, text: r.binary ? '' : r.content.replace(/\r\n?/g, '\n') };
  } catch (err) {
    return { path: p, missing: err.code === 'ENOENT' };
  } finally { await h?.close().catch(() => {}); }
}

ipcMain.handle('shell:reveal', (_e, p) => shell.showItemInFolder(p));

// ---------- updates: check at start (unless switched off), download quietly, install when Recto closes ----------
let updater = null;
function getUpdater() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater; // loaded on first use so a normal start doesn't pay for it
  updater.logger = null;
  updater.on('update-downloaded', info => { updateHere = true; win?.webContents.send('update:ready', info.version); updateQuietly(); });
  return updater;
}
globalThis.__updater = getUpdater; // so an update can be played out without one
// By the clock, Recto may never be closed. So it updates itself while there's nothing on screen, and comes back the same way.
let updateHere = false;
function updateQuietly() {
  if (updateHere && background && !quitting && !win && !quickWin?.isVisible()) getUpdater().quitAndInstall(true, true);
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
ipcMain.handle('file:watch', (_e, paths) => watchFiles(paths));
function watchFiles(paths) {
  const want = new Set(paths);
  for (const [p] of watched) if (!want.has(p)) { fs.unwatchFile(p); watched.delete(p); }
  for (const p of want) {
    if (watched.has(p)) continue;
    // Limit: 1 s stat polling per open file; fine for tens of tabs, use fs.watch on folders if it ever matters.
    const fn = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) win?.webContents.send('file:changed', p); };
    fs.watchFile(p, { interval: 1000 }, fn);
    watched.set(p, fn);
  }
}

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
