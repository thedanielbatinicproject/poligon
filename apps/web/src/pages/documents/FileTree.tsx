import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Diagnostic, DocumentDetail, DocumentFile } from '@poligon/shared';
import { fileTextName, UPLOADABLE_EXTENSIONS } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import type { Peer } from '../../editor/collab';
import { MAIN_TEXT } from '../../editor/collab';
import { diagnosticInFile } from '../../editor/LatexEditor';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { TextField } from '../../ui/Field';
import {
  ChevronIcon,
  FileIcon,
  FilePlusIcon,
  FolderIcon,
  ImageIcon,
  PencilIcon,
  SidebarIcon,
  TrashIcon,
  UploadIcon,
} from '../../ui/icons';
import { Modal } from '../../ui/Modal';
import { baseName, buildTree, folderOf, type TreeNode } from './fileTree';
import { filesKey, useFileUpload } from './useProjectFiles';
import { can } from './useDocument';

export type OpenFile = 'main' | number;

type Props = {
  doc: DocumentDetail;
  files: DocumentFile[];
  active: OpenFile;
  onOpen: (file: OpenFile) => void;
  peers: Peer[];
  diagnostics: Diagnostic[];
  onHide: () => void;
};

type Dialog =
  { mode: 'create'; value: string } | { mode: 'rename'; file: DocumentFile; value: string } | null;

const DRAG_TYPE = 'application/x-poligon-file';

/**
 * The project: the main file and every uploaded or created file, in folders. Text files open in
 * the editor; pictures and PDFs open as a preview. Files can be dropped in from the computer
 * (onto a folder to put them there) or dragged between folders.
 */
export function FileTree({ doc, files, active, onOpen, peers, diagnostics, onHide }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const editable = can(doc, 'edit_content');
  const tree = useMemo(() => buildTree(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saving, setSaving] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const uploadFolder = useRef('');
  const { upload, uploading } = useFileUpload(doc.id);

  const activeFile = typeof active === 'number' ? files.find((f) => f.id === active) : undefined;
  const currentFolder = activeFile ? folderOf(activeFile.name) : '';

  const peersIn = (textName: string) => peers.filter((p) => p.file === textName);
  const errorsIn = (file?: string) =>
    diagnostics.filter((d) => d.severity === 'error' && diagnosticInFile(d, file)).length;

  const refresh = () => void queryClient.invalidateQueries({ queryKey: filesKey(doc.id) });

  const submitDialog = async () => {
    if (!dialog) return;
    setSaving(true);
    try {
      if (dialog.mode === 'create') {
        const res = await api.post<{ file: DocumentFile }>(`/documents/${doc.id}/files/text`, {
          name: dialog.value,
        });
        onOpen(res.file.id);
      } else {
        await api.patch(`/documents/${doc.id}/files/${dialog.file.id}`, { name: dialog.value });
      }
      setDialog(null);
      refresh();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const move = async (fileId: number, folder: string) => {
    const file = files.find((f) => f.id === fileId);
    if (!file || folderOf(file.name) === folder) return;
    try {
      await api.patch(`/documents/${doc.id}/files/${file.id}`, {
        name: folder ? `${folder}/${baseName(file.name)}` : baseName(file.name),
      });
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  const remove = async (file: DocumentFile) => {
    const ok = await confirm({
      title: t('Obrisati datoteku?', 'Delete file?'),
      message: file.name,
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/documents/${doc.id}/files/${file.id}`);
      if (active === file.id) onOpen('main');
      refresh();
    } catch (err) {
      toast.error(err);
    }
  };

  const dropHandlers = (folder: string) =>
    editable
      ? {
          onDragOver: (e: DragEvent) => {
            if (![...e.dataTransfer.types].some((x) => x === 'Files' || x === DRAG_TYPE)) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(folder);
          },
          onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(null);
            const moved = e.dataTransfer.getData(DRAG_TYPE);
            if (moved) void move(Number(moved), folder);
            else if (e.dataTransfer.files.length) void upload(e.dataTransfer.files, folder);
          },
        }
      : {};

  const toggle = (path: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderNodes = (nodes: TreeNode[], depth: number): ReactNode =>
    nodes.map((node) => {
      if (node.type === 'folder') {
        const open = !collapsed.has(node.path);
        return (
          <li key={`d:${node.path}`} role="treeitem" aria-expanded={open}>
            <div
              className={`tree__row tree__folder${dropTarget === node.path ? ' is-drop' : ''}`}
              style={{ paddingLeft: 8 + depth * 14 }}
              {...dropHandlers(node.path)}
            >
              <button className="tree__main" onClick={() => toggle(node.path)}>
                <ChevronIcon size={12} className={`tree__chevron${open ? '' : ' is-closed'}`} />
                <FolderIcon size={15} />
                <span className="tree__name">{node.name}</span>
              </button>
              {editable && (
                <span className="tree__actions">
                  <button
                    className="tree__action"
                    title={t('Nova datoteka u mapi', 'New file in folder')}
                    onClick={() => setDialog({ mode: 'create', value: `${node.path}/` })}
                  >
                    <FilePlusIcon size={13} />
                  </button>
                  <button
                    className="tree__action"
                    title={t('Dodaj datoteke u mapu', 'Upload into folder')}
                    onClick={() => {
                      uploadFolder.current = node.path;
                      input.current?.click();
                    }}
                  >
                    <UploadIcon size={13} />
                  </button>
                </span>
              )}
            </div>
            {open && (
              <ul role="group" className="tree__list">
                {renderNodes(node.children, depth + 1)}
              </ul>
            )}
          </li>
        );
      }
      const f = node.file;
      const isActive = active === f.id;
      const errors = f.editable ? errorsIn(f.name) : 0;
      return (
        <li key={f.id} role="treeitem" aria-selected={isActive}>
          <div
            className={`tree__row${isActive ? ' is-active' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 + 14 }}
            draggable={editable}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_TYPE, String(f.id));
              e.dataTransfer.effectAllowed = 'move';
            }}
          >
            <button
              className="tree__main"
              onClick={() => onOpen(f.id)}
              title={f.name}
              aria-current={isActive ? 'true' : undefined}
            >
              {f.kind === 'image' ? <ImageIcon size={15} /> : <FileIcon size={15} />}
              <span className="tree__name">{node.name}</span>
              {errors > 0 && (
                <span className="tree__errors" title={t('Greške', 'Errors')}>
                  {errors}
                </span>
              )}
              <PeerDots peers={f.editable ? peersIn(fileTextName(f.id)) : []} />
            </button>
            {editable && (
              <span className="tree__actions">
                <button
                  className="tree__action"
                  title={t('Preimenuj ili premjesti', 'Rename or move')}
                  onClick={() => setDialog({ mode: 'rename', file: f, value: f.name })}
                >
                  <PencilIcon size={13} />
                </button>
                <button
                  className="tree__action tree__action--danger"
                  title={t('Obriši', 'Delete')}
                  onClick={() => void remove(f)}
                >
                  <TrashIcon size={13} />
                </button>
              </span>
            )}
          </div>
        </li>
      );
    });

  const mainErrors = errorsIn(undefined);
  return (
    <aside className="tree" aria-label={t('Datoteke projekta', 'Project files')}>
      <div className="tree__head">
        <span className="tree__title">{t('Projekt', 'Project')}</span>
        <span className="grow" />
        {editable && (
          <>
            <Button
              size="sm"
              icon
              title={t('Nova datoteka', 'New file')}
              aria-label={t('Nova datoteka', 'New file')}
              onClick={() =>
                setDialog({ mode: 'create', value: currentFolder ? `${currentFolder}/` : '' })
              }
            >
              <FilePlusIcon size={15} />
            </Button>
            <Button
              size="sm"
              icon
              loading={uploading}
              title={t('Dodaj datoteke', 'Upload files')}
              aria-label={t('Dodaj datoteke', 'Upload files')}
              onClick={() => {
                uploadFolder.current = '';
                input.current?.click();
              }}
            >
              {!uploading && <UploadIcon size={15} />}
            </Button>
          </>
        )}
        <Button
          size="sm"
          icon
          title={t('Sakrij datoteke', 'Hide files')}
          aria-label={t('Sakrij datoteke', 'Hide files')}
          onClick={onHide}
        >
          <SidebarIcon size={15} />
        </Button>
      </div>
      <div className={`tree__body${dropTarget === '' ? ' is-drop' : ''}`} {...dropHandlers('')}>
        <ul role="tree" className="tree__list">
          <li role="treeitem" aria-selected={active === 'main'}>
            <div className={`tree__row tree__row--main${active === 'main' ? ' is-active' : ''}`}>
              <button
                className="tree__main"
                onClick={() => onOpen('main')}
                aria-current={active === 'main' ? 'true' : undefined}
                title={t('Glavna datoteka (kompajlira se)', 'Main file (compiled)')}
              >
                <FileIcon size={15} />
                <span className="tree__name">main.tex</span>
                {mainErrors > 0 && <span className="tree__errors">{mainErrors}</span>}
                <PeerDots peers={peersIn(MAIN_TEXT)} />
              </button>
            </div>
          </li>
          {renderNodes(tree, 0)}
        </ul>
        {editable && (
          <p className="tree__hint muted small">
            {t(
              'Povucite datoteke ovamo ili na mapu. U tekstu: \\input{mapa/datoteka}.',
              'Drop files here or onto a folder. In the text: \\input{folder/file}.',
            )}
          </p>
        )}
      </div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={UPLOADABLE_EXTENSIONS.map((e) => `.${e}`).join(',')}
        onChange={(e) => {
          if (e.target.files?.length) void upload(e.target.files, uploadFolder.current);
          e.target.value = '';
        }}
      />

      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={
          dialog?.mode === 'rename'
            ? t('Preimenuj ili premjesti', 'Rename or move')
            : t('Nova datoteka', 'New file')
        }
        footer={
          <>
            <Button onClick={() => setDialog(null)}>{t('Odustani', 'Cancel')}</Button>
            <Button
              variant="primary"
              loading={saving}
              disabled={!dialog?.value.trim()}
              onClick={() => void submitDialog()}
            >
              {dialog?.mode === 'rename' ? t('Spremi', 'Save') : t('Napravi', 'Create')}
            </Button>
          </>
        }
      >
        {dialog && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitDialog();
            }}
          >
            <TextField
              label={t('Naziv s mapom', 'Name with folder')}
              hint={t(
                'Npr. poglavlja/uvod.tex ili literatura.bib. Mapa nastaje sama.',
                'E.g. chapters/intro.tex or references.bib. Folders are created as needed.',
              )}
              value={dialog.value}
              autoFocus
              onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
            />
          </form>
        )}
      </Modal>
    </aside>
  );
}

function PeerDots({ peers }: { peers: Peer[] }) {
  if (peers.length === 0) return null;
  return (
    <span className="tree__peers">
      {peers.slice(0, 3).map((p) => (
        <span
          key={p.clientId}
          className="tree__peer"
          style={{ background: p.color }}
          title={p.name}
        />
      ))}
    </span>
  );
}
