// Takes the README screenshots: node scripts/screenshots.mjs [outDir] [--only name]
// Uses a throwaway profile and a sample "Garden Notes" folder, so your own settings and files stay untouched.
// --only stops right after that shot. Any page error ends the run with a FAIL line.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? args.splice(onlyAt, 2)[1] : null;
const out = args[0] || path.join(process.cwd(), 'docs', 'screenshots');
const fail = msg => { console.log('FAIL', msg); process.exit(1); };
process.on('unhandledRejection', e => fail(e.message));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'recto-shots-'));
const folder = path.join(profile, 'Garden Notes');
const file = (name, lines) => {
  const p = path.join(folder, name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, lines.join('\n'));
  return p;
};

const js = file('scripts/water.js', [
  '// Work out which beds need water today',
  "import { readFile } from 'node:fs/promises';",
  '',
  'const THIRSTY = 3; // days without rain',
  '',
  'export async function thirstyBeds(path) {',
  "  const beds = JSON.parse(await readFile(path, 'utf8'));",
  '  const today = new Date();',
  '  return beds.filter(bed => {',
  '    const days = (today - new Date(bed.lastWatered)) / 86400000;',
  '    return days >= THIRSTY && !bed.indoors;',
  '  });',
  '}',
  '',
  "console.log(`${(await thirstyBeds('beds.json')).length} beds need a drink`);",
  '',
]);
const md = file('planting.md', [
  '# Spring planting', '',
  'A short list for the long weekend. Nothing fancy.', '',
  '## Beds', '',
  '- **Front bed:** tulips and a few herbs',
  "- **Back bed:** tomatoes, once the frost's gone",
  '- **Pots by the door:** basil, *always* basil', '',
  '## To do', '',
  '1. Turn the compost', '2. Buy seed trays', '3. Fix the gate (again)', '',
  '> The best time to plant a tree was twenty years ago. The second best time is this weekend.', '',
  'Some `code` for good measure.', '',
]);
const csv = file('beds.csv', [
  'Bed,Plant,Planted,Notes', 'Front,Tulips,March,"Red, mostly"', 'Back,Tomatoes,October,Needs a stake', 'Pots,Basil,All year,Always basil', '',
]);
file('notes.txt', ['Ask next door about the hose fitting.', 'Seed trays: the cheap ones crack.', '']);
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ setupDone: true, theme: 'light', tone: 'warm', sidebar: true, folder }));

const app = await electron.launch({ args: ['.', `--user-data-dir=${profile}`, js, md], cwd: process.cwd() });
const page = await app.firstWindow();
page.on('pageerror', e => fail('page error: ' + e.message));
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 740));
await page.waitForSelector('body.ready');
await page.waitForSelector('.cm-content');
await page.waitForTimeout(500);
const r = (fn, arg) => page.evaluate(fn, arg);
const tab = name => page.click(`#tabs .tab:has-text("${name}")`);
const shot = async name => {
  if (only && only !== name) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, name + '.png') });
  console.log('shot', name);
  if (only) { await app.close(); process.exit(0); }
};
const palette = async (keys, text) => { await page.keyboard.press(keys); if (text) await page.keyboard.type(text); await page.waitForTimeout(200); };

// The editor, with the folder in the sidebar.
await tab('water.js');
await shot('editor-light');

// Command palette and go to file.
await palette('Control+Shift+p', 'theme');
await shot('palette');
await page.keyboard.press('Escape');
await palette('Control+p');
await shot('goto-file');
await page.keyboard.press('Escape');

// Split view: the code on the left, the notes beside it.
await r(() => { const z = window.__recto; z.setSplit(z.docs().find(d => /planting\.md/.test(d.path))); });
await shot('split-view');
await r(() => window.__recto.setSplit(null));

// Font picker, previewing a font as you move through the list.
await palette('Control+Shift+p', 'choose the code font');
await page.keyboard.press('Enter');
await page.waitForTimeout(200);
for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
await shot('font-picker');
await page.keyboard.press('Escape');

// Theme picker.
await r(() => window.__recto.openThemes());
await shot('themes');
await page.keyboard.press('Escape');

// A CSV file as a table.
await r(p => window.__recto.openPath(p), csv);
await shot('csv-table');

// Pinned tab, plus the counts and Wrap button in the status bar.
await r(p => window.__recto.openPath(p), path.join(folder, 'notes.txt'));
await tab('notes.txt');
await page.click('#tabs .tab:has-text("notes.txt")', { button: 'right' });
await page.click('#menu >> text="Pin"');
await tab('planting.md');
await shot('pinned-tabs');

// Markdown preview, without the sidebar.
await r(() => { const z = window.__recto; z.setSetting('sidebar', false); z.setSetting('preview', true); });
await shot('markdown-preview');
await r(() => window.__recto.setSetting('preview', false));

// Dark editor.
await r(() => { const z = window.__recto; z.setSetting('sidebar', true); z.pickTheme('warm', 'dark'); });
await tab('water.js');
await shot('editor-dark');

// Page layout in Forest.
await r(() => { const z = window.__recto; z.setSetting('sidebar', false); z.pickTheme('sage', 'dark'); z.setLayout('page'); });
await tab('planting.md');
await page.waitForTimeout(2500); // let the "Page layout" note fade
await shot('page-layout');

await app.close();
if (only) fail(`no shot called ${only}`);
console.log('screenshots saved in', out);
