import { describe, expect, it } from 'vitest';
import type { DocumentFile } from '@poligon/shared';
import { buildTree, folderOf } from './fileTree';

const f = (name: string, id = name.length) => ({ id, name }) as DocumentFile;

describe('buildTree', () => {
  it('nests files in folders, folders first, natural order', () => {
    const tree = buildTree([
      f('z.tex'),
      f('poglavlja/p10.tex'),
      f('poglavlja/p2.tex'),
      f('a.bib'),
      f('poglavlja/dodaci/x.tex'),
    ]);
    expect(tree.map((n) => n.name)).toEqual(['poglavlja', 'a.bib', 'z.tex']);
    const chapters = tree[0]!;
    expect(chapters.type === 'folder' && chapters.children.map((n) => n.name)).toEqual([
      'dodaci',
      'p2.tex',
      'p10.tex',
    ]);
    expect(
      chapters.type === 'folder' && chapters.children[0]!.type === 'folder'
        ? chapters.children[0]!.path
        : null,
    ).toBe('poglavlja/dodaci');
  });
  it('finds the folder of a path', () => {
    expect(folderOf('a/b/c.tex')).toBe('a/b');
    expect(folderOf('c.tex')).toBe('');
  });
});
