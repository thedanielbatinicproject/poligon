import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { toCmSnippet } from './completions';
import { toCmDiagnostics } from './LatexEditor';

describe('toCmSnippet', () => {
  it('turns VS Code tab stops into CodeMirror fields', () => {
    expect(toCmSnippet('frac{${1:num}}{${2:den}}')).toBe('frac{${1:num}}{${2:den}}');
    expect(toCmSnippet('begin{$1}\n\t$0\n\\end{$1}')).toBe('begin{${1}}\n\t${0}\n\\end{${1}}');
  });
  it('drops braces inside placeholder text', () => {
    expect(toCmSnippet('cite{${1:a{b}}')).toBe('cite{${1:ab}}');
  });
});

describe('toCmDiagnostics', () => {
  const state = EditorState.create({ doc: 'a\nbb\nccc' });
  it('marks the whole line TeX named, in the main file only', () => {
    const out = toCmDiagnostics(state, [
      { severity: 'error', file: null, line: 2, message: 'x' },
      { severity: 'warning', file: 'chapter.tex', line: 1, message: 'other file' },
      { severity: 'error', file: null, line: 99, message: 'past the end' },
      { severity: 'info', file: null, line: null, message: 'no line' },
    ]);
    expect(out).toEqual([{ from: 2, to: 4, severity: 'error', message: 'x', source: 'LaTeX' }]);
  });
});
