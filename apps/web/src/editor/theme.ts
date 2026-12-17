import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/** Editor colours come from CSS variables, so the light/dark switch needs no reconfiguration. */
export const poligonTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '14px',
    backgroundColor: 'var(--panel)',
    color: 'var(--text)',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--primary)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)' },
  '.cm-gutters': {
    backgroundColor: 'var(--panel)',
    color: 'var(--muted)',
    borderRight: '1px solid var(--divider)',
  },
  '.cm-activeLine': { backgroundColor: 'rgba(var(--accent-rgb), 0.07)' },
  '.cm-activeLineGutter': {
    backgroundColor: 'rgba(var(--accent-rgb), 0.12)',
    color: 'var(--text)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'rgba(var(--accent-rgb), 0.28) !important',
  },
  '.cm-searchMatch': { backgroundColor: 'var(--selection)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--panel)',
    border: '1px solid var(--border-strong)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow)',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'rgba(var(--accent-rgb), 0.25)',
    color: 'var(--text)',
  },
  '.cm-completionDetail': { color: 'var(--muted)', marginLeft: '1em', fontStyle: 'normal' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)' },
  '.cm-panel input, .cm-panel button': { font: 'inherit', fontSize: '13px' },
  '.cm-ySelectionInfo': {
    fontFamily: 'var(--font-sans)',
    fontWeight: '600',
    opacity: '1',
    padding: '1px 4px',
  },
});

export const poligonHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: 'var(--cm-keyword)', fontWeight: '600' },
    { tag: [tags.operator, tags.punctuation], color: 'var(--cm-operator)' },
    { tag: [tags.variableName, tags.typeName, tags.tagName], color: 'var(--cm-variable)' },
    { tag: [tags.function(tags.variableName), tags.atom], color: 'var(--cm-function)' },
    { tag: tags.string, color: 'var(--cm-string)' },
    { tag: tags.number, color: 'var(--cm-number)' },
    { tag: tags.comment, color: 'var(--cm-comment)', fontStyle: 'italic' },
    { tag: [tags.bracket, tags.squareBracket, tags.brace], color: 'var(--cm-bracket)' },
    { tag: tags.heading, color: 'var(--cm-heading)', fontWeight: '700' },
    { tag: tags.invalid, color: 'var(--cm-invalid)' },
  ]),
);
