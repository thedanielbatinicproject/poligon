import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentDetail, DocumentFile } from '@poligon/shared';
import { UPLOADABLE_EXTENSIONS } from '@poligon/shared';
import { api, ApiRequestError } from '../../lib/api';
import { formatBytes, formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { FileIcon, TrashIcon, UploadIcon } from '../../ui/icons';
import { EmptyState, QueryView } from '../../ui/states';
import { can } from './useDocument';

export function FilesPanel({ doc }: { doc: DocumentDetail }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const key = ['documents', 'files', doc.id];
  const files = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await api.get<{ items: DocumentFile[] }>(`/documents/${doc.id}/files`)).items,
  });
  const editable = can(doc, 'edit_content');

  const upload = async (list: FileList | File[]) => {
    setUploading(true);
    try {
      for (const file of Array.from(list)) {
        const send = (replace: boolean) => {
          const form = new FormData();
          form.append('file', file);
          return api.upload(`/documents/${doc.id}/files${replace ? '?replace=true' : ''}`, form);
        };
        try {
          await send(false);
        } catch (err) {
          if (err instanceof ApiRequestError && err.code === 'file_exists') {
            const ok = await confirm({
              title: t('Datoteka postoji', 'File exists'),
              message: t(
                `Zamijeniti postojeću datoteku ${file.name}?`,
                `Replace the existing ${file.name}?`,
              ),
              confirmLabel: t('Zamijeni', 'Replace'),
            });
            if (ok) await send(true);
          } else {
            toast.error(err);
          }
        }
      }
    } catch (err) {
      toast.error(err);
    } finally {
      setUploading(false);
      void queryClient.invalidateQueries({ queryKey: key });
    }
  };

  const remove = async (f: DocumentFile) => {
    const ok = await confirm({
      title: t('Obrisati datoteku?', 'Delete file?'),
      message: f.name,
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/documents/${doc.id}/files/${f.id}`);
      void queryClient.invalidateQueries({ queryKey: key });
    } catch (err) {
      toast.error(err);
    }
  };

  const copyName = (name: string) => {
    void navigator.clipboard
      ?.writeText(name)
      .then(() => toast.success(t(`Kopirano: ${name}`, `Copied: ${name}`)));
  };

  return (
    <div
      className={`panel stack${dragging ? ' is-dragging' : ''}`}
      onDragOver={(e) => {
        if (!editable) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!editable) return;
        e.preventDefault();
        setDragging(false);
        void upload(e.dataTransfer.files);
      }}
    >
      {editable && (
        <div className="row">
          <Button
            size="sm"
            variant="primary"
            loading={uploading}
            onClick={() => input.current?.click()}
          >
            <UploadIcon size={14} /> {t('Dodaj datoteke', 'Upload files')}
          </Button>
          <span className="muted small">{t('ili ih povucite ovamo', 'or drop them here')}</span>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={UPLOADABLE_EXTENSIONS.map((e) => `.${e}`).join(',')}
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      )}
      <QueryView query={files}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState title={t('Nema datoteka', 'No files')}>
              <span className="muted small">
                {t(
                  'Slike i .bib datoteke koristite po imenu, npr. \\includegraphics{slika.png}.',
                  'Use images and .bib files by name, e.g. \\includegraphics{figure.png}.',
                )}
              </span>
            </EmptyState>
          ) : (
            <ul className="list">
              {items.map((f) => (
                <li key={f.id} className="list-item file-item">
                  {f.kind === 'image' ? (
                    <img className="file-thumb" src={f.url} alt="" loading="lazy" />
                  ) : (
                    <span className="file-thumb file-thumb--icon">
                      <FileIcon />
                    </span>
                  )}
                  <div className="grow file-item__text">
                    <button
                      className="btn btn--link file-item__name"
                      onClick={() => copyName(f.name)}
                      title={t('Kopiraj ime', 'Copy name')}
                    >
                      {f.name}
                    </button>
                    <span className="muted small">
                      {formatBytes(f.sizeBytes)} · {f.uploadedBy.displayName} ·{' '}
                      {formatRelative(f.createdAt, lang)}
                    </span>
                  </div>
                  <a
                    className="btn btn--sm btn--ghost"
                    href={f.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('Otvori', 'Open')}
                  </a>
                  {editable && (
                    <Button
                      size="sm"
                      icon
                      variant="ghost"
                      aria-label={t(`Obriši ${f.name}`, `Delete ${f.name}`)}
                      onClick={() => void remove(f)}
                    >
                      <TrashIcon size={14} />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
    </div>
  );
}
