import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, indentOnInput, StreamLanguage } from '@codemirror/language';
import { stexMath } from '@codemirror/legacy-modes/mode/stex';
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import type { Diagnostic, DocumentViewState } from '@poligon/shared';
import {
  commentsExtension,
  setCommentRanges,
  type CommentActions,
  type CommentRange,
} from './comments';
import { latexCompletionSource } from './completions';
import { poligonHighlight, poligonTheme } from './theme';

export type EditorHandle = { view: EditorView };

type Props = {
  /**
   * Starting text. With `collab` it must be the shared text's current value: yCollab only
   * syncs changes from here on, so an editor started empty would apply them at wrong offsets.
   */
  initialText?: string;
  /** Extra extensions, e.g. yCollab for a shared document. */
  collab?: Extension;
  readOnly?: boolean;
  diagnostics?: Diagnostic[];
  /** Project path of the file being edited (diagnostics are matched to it); none for main. */
  file?: string;
  /** Names of uploaded files, for \includegraphics completion. */
  files?: string[];
  /** Text of the project's other files (labels, .bib keys) for completion. */
  projectText?: () => string;
  onChange?: (text: string) => void;
  /** Ctrl/Cmd+S. Without it the shortcut still keeps the browser's "save page" away. */
  onSave?: () => void;
  /** Ctrl/Cmd+E and Ctrl/Cmd+Enter. */
  onCompile?: () => void;
  /** Comment highlights in this text, and what to do on a selection or a click on one. */
  commentRanges?: CommentRange[];
  commentActions?: CommentActions;
  /** Alt+Enter: show the cursor line in the PDF (SyncTeX). */
  onSyncToPdf?: () => void;
  /** Offer `\insertimage`, which asks for one of the document's images. */
  onInsertImage?: () => void;
  /** Cursor and scroll position to restore when the editor opens. */
  initialView?: DocumentViewState;
  /** Called on every cursor move or scroll; debounce on the receiving side. */
  onViewChange?: (view: { anchor: number; head: number; scrollTop: number }) => void;
  onReady?: (handle: EditorHandle | null) => void;
  label: string;
};

/** Does a diagnostic belong to this file? `file` is a project path, or undefined for main. */
export function diagnosticInFile(d: Diagnostic, file?: string): boolean {
  if (!file) return !d.file || /(^|\/)(poligon-root|main|playground)\.tex$/.test(d.file);
  return d.file === file;
}

/** Diagnostics from the TeX log, placed on the line TeX named (main file unless `file`). */
export function toCmDiagnostics(
  state: EditorState,
  diagnostics: Diagnostic[],
  file?: string,
): CmDiagnostic[] {
  const out: CmDiagnostic[] = [];
  for (const d of diagnostics) {
    if (!d.line || d.line > state.doc.lines) continue;
    if (!diagnosticInFile(d, file)) continue;
    const line = state.doc.line(d.line);
    out.push({
      from: line.from,
      to: line.to,
      severity: d.severity,
      message: d.message,
      source: 'LaTeX',
    });
  }
  return out;
}

export function LatexEditor({
  initialText = '',
  collab,
  readOnly = false,
  diagnostics,
  file,
  files,
  projectText,
  onChange,
  onSave,
  onCompile,
  onSyncToPdf,
  commentRanges,
  commentActions,
  onInsertImage,
  initialView,
  onViewChange,
  onReady,
  label,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readOnlyCompartment = useRef(new Compartment());
  // Latest callbacks without rebuilding the editor.
  const callbacks = useRef({
    onChange,
    onSave,
    onCompile,
    onSyncToPdf,
    commentActions,
    onInsertImage,
    onViewChange,
    files,
    projectText,
  });
  useLayoutEffect(() => {
    callbacks.current = {
      onChange,
      onSave,
      onCompile,
      onSyncToPdf,
      commentActions,
      onInsertImage,
      onViewChange,
      files,
      projectText,
    };
  });

  useEffect(() => {
    const reportView = (view: EditorView) => {
      const { anchor, head } = view.state.selection.main;
      callbacks.current.onViewChange?.({ anchor, head, scrollTop: view.scrollDOM.scrollTop });
    };
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      foldGutter(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      rectangularSelection(),
      crosshairCursor(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      lintGutter(),
      EditorView.lineWrapping,
      StreamLanguage.define(stexMath),
      poligonTheme,
      poligonHighlight,
      autocompletion({
        override: [
          latexCompletionSource({
            files: () => callbacks.current.files ?? [],
            insertImage: () => callbacks.current.onInsertImage,
            projectText: () => callbacks.current.projectText?.() ?? '',
          }),
        ],
        icons: false,
      }),
      keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            callbacks.current.onSave?.();
            return true;
          },
        },
        {
          key: 'Mod-e',
          preventDefault: true,
          run: () => {
            callbacks.current.onCompile?.();
            return true;
          },
        },
        {
          key: 'Mod-Enter',
          preventDefault: true,
          run: () => {
            callbacks.current.onCompile?.();
            return true;
          },
        },
        {
          key: 'Alt-Enter',
          preventDefault: true,
          run: () => {
            if (!callbacks.current.onSyncToPdf) return false;
            callbacks.current.onSyncToPdf();
            return true;
          },
        },
        // Tab takes the highlighted suggestion; without one it indents (indentWithTab below).
        { key: 'Tab', run: acceptCompletion },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      readOnlyCompartment.current.of([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
      commentsExtension({
        enabled: () => !!callbacks.current.commentActions?.enabled(),
        create: (kind, from, to) => callbacks.current.commentActions?.create(kind, from, to),
        select: (id) => callbacks.current.commentActions?.select(id),
        labels: () =>
          callbacks.current.commentActions?.labels() ?? { comment: 'Comment', suggest: 'Suggest' },
      }),
      EditorView.contentAttributes.of({ 'aria-label': label }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) callbacks.current.onChange?.(u.state.doc.toString());
        if (u.selectionSet || u.docChanged) reportView(u.view);
      }),
      EditorView.domEventHandlers({
        scroll: (_e, view) => {
          reportView(view);
          return false;
        },
      }),
    ];
    // Yjs brings its own undo manager; a local history would undo other people's edits.
    if (collab) extensions.push(collab);
    else extensions.push(history(), keymap.of(historyKeymap));

    const view = new EditorView({
      state: EditorState.create({ doc: initialText, extensions }),
      parent: host.current!,
    });
    viewRef.current = view;
    if (initialView) restoreView(view, initialView);
    onReady?.({ view });
    return () => {
      onReady?.(null);
      view.destroy();
      viewRef.current = null;
    };
    // The editor is rebuilt only when the shared document changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collab]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: readOnlyCompartment.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state, diagnostics ?? [], file)));
  }, [diagnostics, collab, file]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setCommentRanges.of(commentRanges ?? []) });
  }, [commentRanges, collab]);

  return <div className="editor-host" ref={host} />;
}

/** Put the cursor and scroll back where they were; positions past the end are clamped. */
export function restoreView(view: EditorView, state: DocumentViewState) {
  const max = view.state.doc.length;
  const anchor = Math.min(state.anchor, max);
  const head = Math.min(state.head, max);
  view.dispatch({ selection: { anchor, head } });
  view.focus();
  // Scroll once the editor has measured its lines; scrollTop on an unmeasured editor is lost.
  view.requestMeasure({
    read: () => null,
    write: () => {
      view.scrollDOM.scrollTop = state.scrollTop;
    },
  });
}

/** Move the cursor to a line and show it (clicking a diagnostic); `select` marks the line. */
export function goToLine(view: EditorView, lineNumber: number, select = false) {
  const line = view.state.doc.line(Math.min(Math.max(1, lineNumber), view.state.doc.lines));
  view.dispatch({
    selection: select ? { anchor: line.from, head: line.to } : { anchor: line.from },
    effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
  });
  view.focus();
}
