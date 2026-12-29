<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="Recto" width="72" height="72">
  </picture>
</p>

<h1 align="center">Recto</h1>

<p align="center">A small, quiet text editor for Windows.<br>
Your files are on the left page and your words are on the right.</p>

<p align="center">
  <a href="https://github.com/DanBierre/Recto/releases/latest/download/Recto-Setup.exe"><strong>Download Recto for Windows</strong></a><br>
  <sub>Windows 10 or 11, 64-bit &middot; about 100 MB &middot; free, and no account</sub><br>
  <sub><a href="https://github.com/DanBierre/Recto/releases/latest">What's new</a> &middot; <a href="https://softlightsoftware.dev/recto.html">Recto's page</a></sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.webp">
    <img src="docs/screenshots/editor-light.webp" alt="Recto as an open book: your files on the left page, a note on the right" width="860">
  </picture>
</p>

I wanted something between Notepad and Sublime: quick enough to open a log file, good enough to write code in, and nice enough to keep notes in. It opens in about a second.

*Recto* is the right-hand page of an open book. It's the page you start writing on, so that's where your words go.

## Get it

1. [Download `Recto-Setup.exe`](https://github.com/DanBierre/Recto/releases/latest/download/Recto-Setup.exe).
2. Run it.
3. If Windows shows **Windows protected your PC**, click **More info**, then **Run anyway**.

That warning is there because the installer isn't signed yet. The source is all here, so you can read it, or [build it yourself](#build-it-yourself) if you'd rather not take my word for it.

## Find what you wrote

<img src="docs/screenshots/search.webp" alt="A search for tomatoes, with the matching lines from three files on the left page and the first one shown on the right" width="860">

Press `Ctrl+P` and type part of a file's name, or any words you remember writing. Recto looks through your open files, older ones, your folder, and the drafts you closed without saving. You see each one on the right page before you open it.

Older files are listed by day with their first words, so you can spot the one you meant without searching at all.

## Jot something down from any app

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/quick-note-dark.webp">
  <img src="docs/screenshots/quick-note-light.webp" alt="The quick note: a small window with a few lines jotted in it, and buttons to open it in Recto or copy it" width="480">
</picture>

`Ctrl+Alt+N` opens a small note over whatever you're doing. `Esc` tucks it away and `Ctrl+Enter` copies the lot. It saves itself, and it's there with your open files next time you're in Recto.

It works while Recto's open. If you want it ready all the time, let Recto start with Windows. That's off unless you turn it on.

## Any colour you like

<img src="docs/screenshots/colours.webp" alt="The same note in four looks: warm paper, pale green, dark plum, and navy with gold ink" width="860">

It starts out black and white. There are eight themes, or you can pick your own paper and ink and Recto keeps the words readable. It can follow Windows light and dark too. The fonts are up to you: one for notes and one for code, from whatever's on your computer.

## A look around

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/commands.webp" alt="Commands in groups on the left page"><br><sub><b>Commands.</b> <code>Ctrl+Shift+P</code>, then type what you want to do.</sub></td>
    <td width="50%"><img src="docs/screenshots/find.webp" alt="Find on the left page, with each matching line listed"><br><sub><b>Find and replace.</b> <code>Ctrl+F</code>. Every match is listed, so you can go straight to the right one.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/preview.webp" alt="A Markdown note with its preview beside it"><br><sub><b>Preview.</b> <code>Ctrl+Shift+M</code>. Your note as a printed page. The tick boxes work.</sub></td>
    <td><img src="docs/screenshots/split-view.webp" alt="Code on the left with a note beside it"><br><sub><b>Split view.</b> Keep a second file beside the one you're in. It's read-only.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/csv-table.webp" alt="A CSV file shown as a table"><br><sub><b>CSV as a table.</b> Switch to the plain text any time, or turn it into JSON.</sub></td>
    <td><img src="docs/screenshots/page-layout.webp" alt="The Page layout, with the note on a sheet of paper"><br><sub><b>Page layout.</b> A centred sheet, nice for longer writing.</sub></td>
  </tr>
</table>

## What else it does

**Writing**
- Markdown marks stay hidden until your cursor's on the line. You can turn that off
- Lists carry on when you press Enter, in plain text notes too
- Word and character counts at the foot of the page
- Focus mode (`F11`) hides everything but the words
- Furigana: write `漢字《かんじ》` and Preview, print and exports put the reading above the word

**Code**
- Syntax highlighting for the usual languages
- Multiple cursors and column select
- Move, sort, join and tidy lines, or change their case
- Go to a line or a symbol, and find across a folder

**Files**
- Print, or export to PDF, a web page, a Word document or plain text (`Ctrl+Shift+E`)
- Opens pictures and PDFs to look at, and pulls the words out of Word files
- Keeps each file's encoding and line endings. That covers UTF-8, UTF-16 and Windows-1252, plus Shift-JIS and EUC-JP for older Japanese files. If a file mixes two kinds of line ending, Recto tidies it to one and tells you
- Compares a file with the saved one, an earlier version, or another file
- "Edit with Recto" in the Explorer right-click menu, if you want it

## It looks after your words

- **Everything comes back.** Close Recto or restart Windows, and your files and unsaved notes are there next time.
- **Closed a note without saving?** You've got 30 days to bring it back with `Ctrl+Shift+T`.
- **Earlier versions are kept** when you save, so you can go back to one.
- **It won't save over someone else's change.** If another program changes a file you're editing, Recto keeps your edits, tells you, and asks first.
- **You can see what you've changed.** A small mark sits beside each line you've touched since you last saved.

## What it leaves out

- **No AI and no account.** Nothing to sign in to, and nothing trying to finish your sentences.
- **No tracking.** No telemetry and no crash reports. Your words stay on your computer.
- **No nagging.** Updates download quietly and go in when you close Recto. Checking GitHub for them is the only time it goes online by itself, and you can turn that off in Settings.
- **No pop-ups over your work.** Commands, Find and Settings open on the left page. In a small window they share the space.

## Shortcuts

| Keys | Does |
| --- | --- |
| `Ctrl+P` | Find a file, or words you wrote |
| `Ctrl+Shift+P` | Commands |
| `Ctrl+Alt+N` | Quick note, from any app |
| `Ctrl+F` / `Ctrl+H` | Find / replace |
| `Ctrl+Shift+F` | Find in folder, or search your notes |
| `Ctrl+Shift+T` | Reopen closed file or draft |
| `Ctrl+K` then `B` | Show or hide the left page |
| `Ctrl+Shift+M` | Preview |
| `Ctrl+Shift+E` | Export or print |
| `F11` | Focus mode |

<details>
<summary>More, for editing</summary>

| Keys | Does |
| --- | --- |
| `Ctrl+G` / `Ctrl+R` | Go to line / symbol |
| `Ctrl+D` | Select next match |
| `Ctrl+Shift+L` | Cursor on each selected line |
| `Ctrl+Shift+D` | Duplicate line |
| `Ctrl+Shift+K` | Delete line |
| `Ctrl+Shift+↑` / `↓` | Move line |
| `Ctrl+J` | Join lines |
| `Ctrl+/` | Toggle comment |
| `Ctrl+B` / `Ctrl+I` | Bold / italic, in Markdown |
| `Alt+Z` | Word wrap |

</details>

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

It ends up in `release/`. It installs for your user only, so it doesn't need admin rights.

<details>
<summary>Putting out a release</summary>

Bump `version` in `package.json`, run `npm run dist`, then upload everything in `release/upload/` to a new GitHub release. Recto's updater reads `latest.yml` and the plain installer from there, so all four files need to go up.

</details>

Recto is built with [Electron](https://www.electronjs.org) and [CodeMirror 6](https://codemirror.net).

## A bit of history

I built Recto last year for myself and kept it private for a while. Then it felt like time to put it out there.

## Contributing

Contributions are very welcome, big or small.

One spot that could really use a hand is the setup window in [`build/setup.cs`](build/setup.cs). It's C#, and I'm not the best at C#, so some of it is probably up to interpretation. If you know your way around WinForms and spot something odd, I'd really appreciate a pull request or an issue.

## Licence

[MIT](LICENSE).
