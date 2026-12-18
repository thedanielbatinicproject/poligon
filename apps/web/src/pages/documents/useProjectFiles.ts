import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentFile } from '@poligon/shared';
import { api, ApiRequestError } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSocketEvent } from '../../lib/realtime';
import { useToast } from '../../lib/toast';
import { useConfirm } from '../../ui/confirm';

export const filesKey = (documentId: number) => ['documents', 'files', documentId];

/** The document's project files, kept current when anyone adds, renames or deletes one. */
export function useProjectFiles(documentId: number) {
  const queryClient = useQueryClient();
  useSocketEvent(
    'document.files_changed',
    useCallback(
      (p: { documentId: number }) => {
        if (p.documentId === documentId)
          void queryClient.invalidateQueries({ queryKey: filesKey(documentId) });
      },
      [documentId, queryClient],
    ),
  );
  return useQuery({
    queryKey: filesKey(documentId),
    queryFn: async () =>
      (await api.get<{ items: DocumentFile[] }>(`/documents/${documentId}/files`)).items,
  });
}

/** Upload files (optionally into a folder), asking before replacing one with the same name. */
export function useFileUpload(documentId: number) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);

  const upload = useCallback(
    async (list: FileList | File[], folder?: string) => {
      setUploading(true);
      const done: DocumentFile[] = [];
      try {
        for (const file of Array.from(list)) {
          const send = async (replace: boolean) => {
            const form = new FormData();
            form.append('file', file);
            const query = new URLSearchParams();
            if (replace) query.set('replace', 'true');
            if (folder) query.set('folder', folder);
            const qs = query.toString();
            const res = await api.upload<{ file: DocumentFile }>(
              `/documents/${documentId}/files${qs ? `?${qs}` : ''}`,
              form,
            );
            done.push(res.file);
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
        void queryClient.invalidateQueries({ queryKey: filesKey(documentId) });
      }
      return done;
    },
    [confirm, documentId, queryClient, t, toast],
  );

  return { upload, uploading };
}
