<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Recto" width="72" height="72">
  </picture>
</p>

<h1 align="center">Recto</h1>

<p align="center">A small, quiet text editor for Windows.<br>
It opens fast, stays out of the way, and doesn't ask you to sign in to anything.</p>

<p align="center">
  <a href="https://github.com/DanBierre/recto/releases/latest/download/Recto-Setup.exe"><strong>Download Recto for Windows</strong></a><br>
  <sub>Windows 10 or 11, 64-bit &middot; about 100 MB &middot; free</sub><br>
  <sub><a href="https://softlightsoftware.dev/recto.html">More on the Recto page</a></sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.png">
    <img src="docs/screenshots/editor-light.png" alt="Recto as an open book: your files on the left page, a note on the right" width="800">
  </picture>
</p>

I built it because I wanted something between Notepad and Sublime: quick enough to open a log file, good enough to write code in.

*Recto* is the right-hand page of an open book. It's the page you start writing on, so that's where your words go. The left page has your files.

## Get it

1. [Download `Recto-Setup.exe`](https://github.com/DanBierre/recto/releases/latest/download/Recto-Setup.exe).
2. Run it.
3. If Windows shows **Windows protected your PC**, click **More info**, then **Run anyway**.

That warning is there because the installer isn't signed yet. The source is all in this repo, so you can read it or build the installer yourself (see below) if you'd rather not take my word for it.

Recto is free and [MIT licensed](LICENSE).

## A look around

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/palette.png" alt="Commands in groups on the left page, with a file open on the right"><br><sub><b>Commands.</b> <code>Ctrl+Shift+P</code>. Every setting lives here too.</sub></td>
    <td width="50%"><img src="docs/screenshots/search.png" alt="Searching for a word, with the matching lines listed on the left page"><br><sub><b>Find a file, or words you wrote.</b> <code>Ctrl+P</code>. It looks in open files, older ones and drafts you closed.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/markdown-preview.png" alt="A Markdown file with a rendered preview beside it"><br><sub><b>Preview.</b> <code>Ctrl+Shift+M</code>. Your note as a printed page, in your own font.</sub></td>
    <td><img src="docs/screenshots/page-layout.png" alt="The Page layout in a dark green theme"><br><sub><b>Page layout.</b> A centred sheet, nice for writing.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/themes.png" alt="Settings on the left page, with the themes and your own paper and ink colours"><br><sub><b>Any colour you like.</b> Eight themes, or pick your own paper and ink.</sub></td>
    <td><img src="docs/screenshots/csv-table.png" alt="A CSV file shown as a table"><br><sub><b>CSV as a table.</b> Switch to the raw text any time.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/split-view.png" alt="Two files side by side, the one on the right read-only"><br><sub><b>Split view.</b> Keep a second file open beside the one you're writing in. It's read-only.</sub></td>
    <td><img src="docs/screenshots/font-picker.png" alt="The font picker, listing code fonts"><br><sub><b>Pick your fonts.</b> One for notes, one for code. Move through the list and it previews live.</sub></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/pinned-tabs.png" alt="The left page showing the open files, a pinned one first, and earlier files by day" width="50%"><br><sub><b>Your files.</b> Open ones at the top, then the rest by day. Pin one and it won't close by accident.</sub></td>
  </tr>
</table>

The first time it runs, Recto asks a few quick questions (theme, layout, font, right-click menu, desktop shortcut, starting with Windows). You can skip them, and change any of it later.

## What it does

- **Quick note.** Press `Ctrl+Alt+N` in any app and a small note opens over the top. `Esc` tucks it away, `Ctrl+Enter` copies it all, and it turns up in Recto with your open files. It saves itself. Let Recto start with Windows and it's always ready, or leave that off and it works while Recto's open
- **One box to find things.** Type part of a file name, or any words you remember writing. It looks through open files, older files, your folder and drafts you closed, and shows you each one before you open it
- Older files are grouped by day, each with its first words, so you can spot the one you meant
- Everything comes back after a restart, unsaved notes included
- Syntax highlighting for the usual languages
- **Print, or export to PDF, a web page, a Word document or plain text.** Click **Export** at the top right, or press `Ctrl+Shift+E`
- A few labelled buttons at the top right that fit the file: Export and Copy all on anything with text, Preview for notes, Table and To JSON for CSV, and Split for code
- Go to line, go to symbol and a searchable list of commands
- Find and replace, with every match listed by line, plus find across an open folder
- A small mark beside each line you've changed since you last saved
- Multiple cursors, column select, move and duplicate lines
- Preview for Markdown and plain notes. Tick boxes work, and links open your other notes
- Markdown marks stay hidden until your cursor's on the line. You can turn that off
- Furigana: write `漢字《かんじ》` and Preview, print and exports put the reading above the word
- Lists carry on when you press Enter, in plain text notes too
- Closed a note without saving? You've got 30 days to bring it back with `Ctrl+Shift+T`
- Split view: a read-only copy of any file beside the one you're typing in
- Pin a file to keep it at the top and safe from a stray close
- Word and character counts, and a Wrap button, at the foot of the page
- Line tools in Commands: sort, tidy spaces, change case
- Turn a CSV into JSON and back again, each as a new file
- Opens more than text: pictures and PDFs to look at, CSV files as a table, and the words out of Word files
- Black and white to start with. There are eight themes (White, Black, Paper, Ink, Sage, Forest, Rose and Plum), or pick any paper and ink colour you like and Recto keeps it readable. It can follow Windows light and dark too
- Three layouts: Classic, Page (a centred sheet, nice for writing) and Focus
- Pick your own fonts from Commands (`Font: choose…`): one for notes, one for code. It only lists fonts installed on your computer, shows each in its own style, and previews as you move
- Keeps your file's encoding (UTF-8, UTF-16, Windows-1252, and Shift-JIS or EUC-JP for older Japanese files) and line endings (Windows or Unix) as they were. A file with a mix of the two gets tidied to one style, and Recto tells you when it opens
- Can start with a blank page instead of your last files, if you'd rather
- "Edit with Recto" in the Explorer right-click menu

## Why Recto

Most of these came from people's gripes about the editors they already use. Recto just doesn't do the annoying bit.

- **No AI, no account.** It's a text editor. There's nothing to sign in to and nothing trying to finish your sentences.
- **No licence pop-ups or update nags.** It's free, and it won't interrupt you to say so.
- **Sends nothing but an update check, out of the box.** No telemetry, no crash reports. When Recto starts it asks GitHub if there's a newer version, and downloads it if there is. It installs when you close Recto. If you let Recto wait next to the clock, it asks once a day too, and installs while nothing's on screen. That's the only trip it makes, and you can turn it off in Settings. Pictures from the web don't load in Preview unless you switch them on. Your words stay on your computer.
- **Quiet notes instead of pop-ups.** Saved, exported, reloaded: a small note shows in the corner and fades. Nothing to click away.
- **No clutter.** No toolbars and no ribbon. `Ctrl+K` then `B` hides the left page, and focus mode (`F11`) hides the rest too.
- **Settings you can type.** Press `Ctrl+Shift+P` and type what you want to change. They're all in Settings too, on `Ctrl+,`.
- **Reloads saved files quietly.** If another program changes a file you haven't touched, Recto just shows the new version. If you've got unsaved edits, it keeps them and lets you know, and it asks before saving over the other version.
- **Unsaved notes come back.** Close it, restart Windows, whatever. Your drafts are there next time.
- **Opening a file twice goes to the one you've already got.** No second copy to get confused by.
- **Nothing swaps itself out.** A file you open stays open until you close it.
- **Opens in about three-quarters of a second.** Measured on a normal laptop, cold start to cursor.

## Shortcuts

| Keys | Does |
| --- | --- |
| `Ctrl+Alt+N` | Quick note, from any app |
| `Ctrl+P` | Find a file, or words you wrote |
| `Ctrl+Shift+P` | Commands |
| `Ctrl+G` / `Ctrl+R` | Go to line / symbol |
| `Ctrl+F` / `Ctrl+H` | Find / replace |
| `Ctrl+Shift+F` | Find in folder, or search your notes |
| `Ctrl+D` | Select next match |
| `Ctrl+Shift+L` | Cursor on each selected line |
| `Ctrl+Shift+D` | Duplicate line |
| `Ctrl+Shift+K` | Delete line |
| `Ctrl+/` | Toggle comment |
| `Ctrl+Shift+T` | Reopen closed file or draft |
| `Ctrl+B` | Show or hide the left page (it's bold in a Markdown note, so press `Ctrl+K` then `B` there) |
| `Ctrl+Shift+M` | Preview |
| `F11` | Focus mode |
| `Ctrl+Shift+E` | Export or print |
| `Alt+Z` | Word wrap |

Commands lists the rest.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm start
```

To make the Windows installer:

```bash
npm run dist
```

The installer ends up in `release/`. It installs for your user only, so it doesn't need admin rights.

To put out a release, bump `version` in `package.json`, run `npm run dist`, then upload everything in `release/upload/` to a new GitHub release. Recto's updater reads `latest.yml` and the plain installer from there, so all four files need to go up.

## Built with

[Electron](https://www.electronjs.org) and [CodeMirror 6](https://codemirror.net).

## A bit of history

I built Recto last year for myself and kept it private. It's been my everyday editor since, so it felt like time to put it out there.

## Contributing

Contributions are very welcome, big or small.

One spot that could really use a hand: the setup window in [`build/setup.cs`](build/setup.cs). It's C#, and I'm not the best at C#, so some of it is probably up to interpretation. If you know your way around WinForms and spot something odd, a pull request or an issue would be much appreciated.

## Licence

MIT. See [LICENSE](LICENSE).
