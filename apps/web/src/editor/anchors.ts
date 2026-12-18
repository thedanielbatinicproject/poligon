import * as Y from 'yjs';

/**
 * Comment anchors are Yjs relative positions: they stay attached to the same characters while
 * anyone edits around them. Stored base64 encoded.
 */
export function encodeAnchor(text: Y.Text, index: number, assoc = 0): string {
  const bytes = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, assoc));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

/** Where an anchor is now in `text`, or null if it points elsewhere or its text is gone. */
export function resolveAnchor(text: Y.Text, anchor: string): number | null {
  if (!text.doc) return null;
  try {
    const bytes = Uint8Array.from(atob(anchor), (c) => c.charCodeAt(0));
    const abs = Y.createAbsolutePositionFromRelativePosition(
      Y.decodeRelativePosition(bytes),
      text.doc,
    );
    return abs && abs.type === text ? abs.index : null;
  } catch {
    return null;
  }
}

/** A comment's current range in `text`; null when it cannot be placed. */
export function resolveRange(
  text: Y.Text,
  start: string | null,
  end: string | null,
): { from: number; to: number } | null {
  if (!start || !end) return null;
  const from = resolveAnchor(text, start);
  const to = resolveAnchor(text, end);
  if (from === null || to === null || to < from) return null;
  return { from, to };
}
