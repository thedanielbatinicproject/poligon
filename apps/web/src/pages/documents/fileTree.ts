import type { DocumentFile } from '@poligon/shared';

export type TreeFolder = {
  type: 'folder';
  name: string;
  /** Full path, e.g. "poglavlja/dodaci". */
  path: string;
  children: TreeNode[];
};
export type TreeFile = { type: 'file'; name: string; file: DocumentFile };
export type TreeNode = TreeFolder | TreeFile;

/** Folders first, then files, each alphabetically (Croatian collation, numbers in order). */
const collator = new Intl.Collator('hr', { numeric: true, sensitivity: 'base' });

/** Turn flat project paths ("poglavlja/uvod.tex") into a folder tree. */
export function buildTree(files: DocumentFile[]): TreeNode[] {
  const root: TreeFolder = { type: 'folder', name: '', path: '', children: [] };
  for (const file of files) {
    const parts = file.name.split('/');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.children.find(
        (c): c is TreeFolder => c.type === 'folder' && c.name === part,
      );
      if (!next) {
        next = { type: 'folder', name: part, path, children: [] };
        folder.children.push(next);
      }
      folder = next;
    }
    folder.children.push({ type: 'file', name: parts[parts.length - 1]!, file });
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) =>
      a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : collator.compare(a.name, b.name),
    );
    nodes.forEach((n) => n.type === 'folder' && sort(n.children));
  };
  sort(root.children);
  return root.children;
}

export const folderOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
