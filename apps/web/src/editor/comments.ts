import {
  type EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  showTooltip,
  WidgetType,
  type DecorationSet,
  type Tooltip,
} from '@codemirror/view';

/** A comment's place in the open text (resolved from its Yjs anchors). */
export type CommentRange = {
  id: number;
  from: number;
  to: number;
  /** Replacement text of a suggested change, shown inline after the struck-out text. */
  suggestion: string | null;
  active: boolean;
};

export type CommentActions = {
  /** May the user comment at all (shows the selection tooltip)? */
  enabled: () => boolean;
  /** "Komentiraj" or "Predloži izmjenu" on the selected text. */
  create: (kind: 'comment' | 'suggestion', from: number, to: number) => void;
  /** Clicked inside commented text. */
  select: (id: number) => void;
  labels: () => { comment: string; suggest: string };
};

export const setCommentRanges = StateEffect.define<CommentRange[]>();

class InsertWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  override eq(other: InsertWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-suggest-ins';
    span.textContent = this.text || '∅';
    return span;
  }
  override ignoreEvent() {
    return false;
  }
}

function build(ranges: CommentRange[], length: number): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const r of ranges) {
    const from = Math.max(0, Math.min(r.from, length));
    const to = Math.max(from, Math.min(r.to, length));
    const cls = `cm-comment${r.active ? ' cm-comment--active' : ''}${
      r.suggestion !== null ? ' cm-suggest-del' : ''
    }`;
    if (to > from) {
      out.push(
        Decoration.mark({ class: cls, attributes: { 'data-comment': String(r.id) } }).range(
          from,
          to,
        ),
      );
    }
    if (r.suggestion !== null) {
      out.push(Decoration.widget({ widget: new InsertWidget(r.suggestion), side: 1 }).range(to));
    }
  }
  return Decoration.set(out, true);
}

/** Highlights of commented text; decorations move with every edit, local or remote. */
const commentField = StateField.define<{ ranges: CommentRange[]; deco: DecorationSet }>({
  create: () => ({ ranges: [], deco: Decoration.none }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setCommentRanges)) {
        return { ranges: e.value, deco: build(e.value, tr.state.doc.length) };
      }
    }
    if (!tr.docChanged) return value;
    const ranges = value.ranges.map((r) => ({
      ...r,
      from: tr.changes.mapPos(r.from, 1),
      to: tr.changes.mapPos(r.to, -1),
    }));
    return { ranges, deco: value.deco.map(tr.changes) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** Comment ranges at a position, smallest first. */
export function commentsAt(state: EditorState, pos: number): number[] {
  return state
    .field(commentField)
    .ranges.filter((r) => r.from <= pos && pos <= r.to)
    .sort((a, b) => a.to - a.from - (b.to - b.from))
    .map((r) => r.id);
}

/** The editor side of comments: highlights, a tooltip on selections, clicks on highlights. */
export function commentsExtension(actions: CommentActions): Extension {
  const tooltip = StateField.define<readonly Tooltip[]>({
    create: () => [],
    update(value, tr) {
      if (!tr.docChanged && !tr.selection) return value;
      const sel = tr.state.selection.main;
      if (sel.empty || !actions.enabled()) return [];
      return [
        {
          pos: sel.head,
          above: sel.head <= sel.anchor,
          strictSide: false,
          arrow: true,
          create: (view) => {
            const dom = document.createElement('div');
            dom.className = 'cm-comment-tip';
            const { comment, suggest } = actions.labels();
            for (const [kind, label] of [
              ['comment', comment],
              ['suggestion', suggest],
            ] as const) {
              const b = document.createElement('button');
              b.type = 'button';
              b.textContent = label;
              // mousedown, not click: the editor would otherwise lose its selection first.
              b.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const { from, to } = view.state.selection.main;
                actions.create(kind, from, to);
              });
              dom.append(b);
            }
            return { dom };
          },
        },
      ];
    },
    provide: (f) => showTooltip.computeN([f], (state) => state.field(f)),
  });

  return [
    commentField,
    tooltip,
    EditorView.domEventHandlers({
      click: (e, view) => {
        const target = (e.target as HTMLElement).closest('[data-comment], .cm-suggest-ins');
        if (!target) return false;
        const pos = view.posAtDOM(target);
        const [id] = commentsAt(view.state, pos);
        if (id !== undefined && view.state.selection.main.empty) actions.select(id);
        return false;
      },
    }),
  ];
}
