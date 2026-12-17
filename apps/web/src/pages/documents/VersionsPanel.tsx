import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentDetail, DocumentVersion, DocumentVersionDetail } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { Modal } from '../../ui/Modal';
import { EmptyState, Loading, QueryView } from '../../ui/states';
import { can } from './useDocument';

export function VersionsPanel({ doc, pdfUpToDate }: { doc: DocumentDetail; pdfUpToDate: boolean }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const key = ['documents', 'versions', doc.id];
  const [label, setLabel] = useState('');
  const [withPdf, setWithPdf] = useState(true);
  const [viewing, setViewing] = useState<number | null>(null);

  const versions = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await api.get<{ items: DocumentVersion[] }>(`/documents/${doc.id}/versions`)).items,
  });

  const create = useMutation({
    mutationFn: () =>
      api.post(`/documents/${doc.id}/versions`, {
        label: label.trim() || null,
        withPdf: withPdf && pdfUpToDate,
      }),
    onSuccess: () => {
      setLabel('');
      toast.success(t('Verzija je spremljena.', 'Version saved.'));
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: toast.error,
  });

  const restore = async (v: DocumentVersion) => {
    const ok = await confirm({
      title: t(`Vratiti verziju ${v.versionNumber}?`, `Restore version ${v.versionNumber}?`),
      message: t(
        'Tekst dokumenta zamijenit će se tekstom ove verzije za sve koji ga uređuju. Trenutni tekst spremite kao verziju ako ga želite sačuvati.',
        'The document text will be replaced with this version for everyone editing it. Save the current text as a version first if you want to keep it.',
      ),
      confirmLabel: t('Vrati', 'Restore'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.post(`/documents/${doc.id}/versions/${v.id}/restore`);
      toast.success(t('Verzija je vraćena.', 'Version restored.'));
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div className="panel stack">
      {can(doc, 'create_version') && (
        <form
          className="card stack version-form"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <input
            className="input"
            placeholder={t('Oznaka verzije (neobavezno)', 'Version label (optional)')}
            maxLength={200}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <label className="checkbox small">
            <input
              type="checkbox"
              checked={withPdf && pdfUpToDate}
              disabled={!pdfUpToDate}
              onChange={(e) => setWithPdf(e.target.checked)}
            />
            {pdfUpToDate
              ? t('Priloži trenutni PDF', 'Attach the current PDF')
              : t(
                  'PDF nije ažuran – kompajlirajte da ga priložite',
                  'PDF is out of date – compile to attach it',
                )}
          </label>
          <Button type="submit" variant="primary" size="sm" loading={create.isPending}>
            {t('Spremi verziju', 'Save version')}
          </Button>
        </form>
      )}
      <QueryView query={versions}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState title={t('Još nema verzija', 'No versions yet')} />
          ) : (
            <ul className="list">
              {items.map((v) => (
                <li key={v.id} className="list-item version-item">
                  <span className="version-item__num">v{v.versionNumber}</span>
                  <div className="grow">
                    <div>
                      {v.label ?? <span className="muted">{t('bez oznake', 'no label')}</span>}
                    </div>
                    <div className="muted small">
                      {v.createdBy.displayName} · {formatDateTime(v.createdAt, lang)}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => setViewing(v.id)}>
                    {t('Tekst', 'Text')}
                  </Button>
                  {v.hasPdf && (
                    <a
                      className="btn btn--sm btn--ghost"
                      href={`/api/documents/${doc.id}/versions/${v.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      PDF
                    </a>
                  )}
                  {can(doc, 'edit_content') && (
                    <Button size="sm" onClick={() => void restore(v)}>
                      {t('Vrati', 'Restore')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
      {viewing !== null && (
        <VersionTextModal docId={doc.id} versionId={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

function VersionTextModal({
  docId,
  versionId,
  onClose,
}: {
  docId: number;
  versionId: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const version = useQuery({
    queryKey: ['documents', 'version', docId, versionId],
    queryFn: async () =>
      (
        await api.get<{ version: DocumentVersionDetail }>(
          `/documents/${docId}/versions/${versionId}`,
        )
      ).version,
  });
  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={
        version.data
          ? `v${version.data.versionNumber}${version.data.label ? ` – ${version.data.label}` : ''}`
          : t('Verzija', 'Version')
      }
    >
      {version.isPending ? (
        <Loading />
      ) : (
        <QueryView query={version}>
          {(v) => <pre className="version-text">{v.latexSnapshot}</pre>}
        </QueryView>
      )}
    </Modal>
  );
}
