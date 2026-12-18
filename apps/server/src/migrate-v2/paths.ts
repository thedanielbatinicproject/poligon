import path from 'node:path';

/** A path under `root` only; anything that would leave it reads as missing. */
export function resolveUnder(root: string, relativePath: string): string | null {
  const base = path.resolve(root);
  const target = path.resolve(base, relativePath.replace(/^[/\\]+/, ''));
  return target === base || target.startsWith(base + path.sep) ? target : null;
}
