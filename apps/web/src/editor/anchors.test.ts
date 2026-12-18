import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { encodeAnchor, resolveRange } from './anchors';

describe('comment anchors', () => {
  it('follow the text as it is edited around them', () => {
    const doc = new Y.Doc();
    const text = doc.getText('codemirror');
    text.insert(0, 'Ovo je rečenica.');
    const start = encodeAnchor(text, 7);
    const end = encodeAnchor(text, 15, -1); // "rečenica"
    text.insert(0, 'Uvod. ');
    text.insert(text.length, ' Kraj.');
    const r = resolveRange(text, start, end)!;
    expect(text.toString().slice(r.from, r.to)).toBe('rečenica');
    // Typing right after the range does not extend it.
    text.insert(r.to, 'X');
    const r2 = resolveRange(text, start, end)!;
    expect(text.toString().slice(r2.from, r2.to)).toBe('rečenica');
  });
  it('does not resolve in another text', () => {
    const doc = new Y.Doc();
    const a = doc.getText('codemirror');
    const b = doc.getText('file:1');
    a.insert(0, 'abc');
    b.insert(0, 'abc');
    expect(resolveRange(b, encodeAnchor(a, 0), encodeAnchor(a, 2, -1))).toBeNull();
    expect(resolveRange(a, 'nije-base64!', 'x')).toBeNull();
  });
});
