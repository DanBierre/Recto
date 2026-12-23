// Markdown's marks (#, **, `, link addresses) step out of the way until the cursor is on their line.
// The text itself never changes. Lists, quotes, tables and code blocks keep theirs, since those marks are the shape of the thing.
import { ViewPlugin, Decoration } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder } from '@codemirror/state';

const hide = Decoration.replace({});
const MARKS = new Set(['HeaderMark', 'EmphasisMark', 'StrikethroughMark', 'CodeMark', 'LinkMark', 'URL']);

function build(view) {
  const { state } = view, out = new RangeSetBuilder();
  const live = state.readOnly ? [] : state.selection.ranges.map(r => [state.doc.lineAt(r.from).from, state.doc.lineAt(r.to).to]);
  let last = -1;
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter(n) {
        if (n.name === 'Image' || n.name === 'FencedCode' || n.name === 'LinkReference' || n.name === 'Autolink') return false;
        if (!MARKS.has(n.name) || n.from < last) return;
        const parent = n.node.parent?.name;
        // Only [words](address). A bare web address, or a [reference], has nothing else to show.
        if (n.name === 'URL' || n.name === 'LinkMark') {
          if (parent !== 'Link' || !n.node.parent.getChild('URL')) return;
        }
        if (n.name === 'HeaderMark' && parent?.startsWith('Setext')) return;
        const line = state.doc.lineAt(n.from);
        if (n.to > line.to || live.some(([a, b]) => n.from <= b && n.to >= a)) return;
        // "# " goes with its space, so the heading starts at the margin.
        const end = n.name === 'HeaderMark' && n.from === line.from ? n.to + /^\s*/.exec(state.sliceDoc(n.to, line.to))[0].length : n.to;
        if (end > n.from) out.add(n.from, end, hide);
        last = end;
      },
    });
  }
  return out.finish();
}

export const quietMarks = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = build(view); this.tree = syntaxTree(view.state); }
  update(u) {
    const tree = syntaxTree(u.state);
    if (u.docChanged || u.selectionSet || u.viewportChanged || tree !== this.tree) { this.decorations = build(u.view); this.tree = tree; }
  }
}, { decorations: v => v.decorations });
