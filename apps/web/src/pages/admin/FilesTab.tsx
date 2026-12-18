import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AdminFile, AdminFilePage, FileKind } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { useDebounced } from '../../components/history/filters';
import { UserPicker } from '../../components/UserPicker';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { FilterSelect } from '../../ui/FilterSelect';
import { TrashIcon } from '../../ui/icons';
import { Pager } from '../../ui/Pager';
import { EmptyState, QueryView } from '../../ui/states';
import { useDocumentFromParam } from './useDocumentParam';
import { useUserFromParam } from './DocumentsTab';

const KINDS: FileKind[] = ['image', 'pdf', 'bib', 'tex', 'other'];

export function useKindLabel() {
  const { t } = useI18n();
  return (k: FileKind) =>
    ({
      image: t('Slike', 'Images'),
      pdf: 'PDF',
      bib: 'BibTeX',
      tex: 'TeX',
      other: t('Ostalo', 'Other'),
    })[k];
}

type Sort = 'newest' | 'oldest' | 'largest' | 'smallest' | 'name';

/** Every uploaded file, across all documents: where the space goes, and cleanup. */
export function FilesTab() {
  const { t } = useI18n();
  const kindLabel = useKindLabel();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [kind, setKind] = useState<'' | FileKind>('');
  const [minBytes, setMinBytes] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const { user, userId, setUser } = useUserFromParam('userId');
  const { documentId, documentChip } = useDocumentFromParam();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const reset =
    <T,>(fn: (v: T) => void) =>
    (v: T) => {
      fn(v);
      setPage(1);
    };

  const list = useQuery({
    queryKey: ['admin', 'files', q, kind, minBytes, sort, userId, documentId, page, pageSize],
    queryFn: () =>
      api.get<AdminFilePage>(
        `/admin/files${qs({ q, kind, minBytes, sort, userId, documentId, page, pageSize })}`,
      ),
    placeholderData: keepPreviousData,
  });
  const kinds = list.data?.kinds;
  const all = kinds ? Object.values(kinds).reduce((a, k) => a + k.count, 0) : undefined;
  const allBytes = kinds ? Object.values(kinds).reduce((a, k) => a + k.bytes, 0) : 0;

  return (
    <section className="card stack">
      <div className="status-chips" role="group" aria-label={t('Vrsta datoteke', 'File kind')}>
        <button
          type="button"
          className={`status-chip${kind === '' ? ' status-chip--active' : ''}`}
          onClick={() => reset(setKind)('')}
        >
          {t('Sve', 'All')} <span className="status-chip__n">{all ?? '…'}</span>
          <span className="muted small">{formatBytes(allBytes)}</span>
        </button>
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className={`status-chip${kind === k ? ' status-chip--active' : ''}`}
            onClick={() => reset(setKind)(kind === k ? '' : k)}
          >
            {kindLabel(k)} <span className="status-chip__n">{kinds?.[k].count ?? 0}</span>
            {kinds && kinds[k].bytes > 0 && (
              <span className="muted small">{formatBytes(kinds[k].bytes)}</span>
            )}
          </button>
        ))}
      </div>

      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder={t('Ime datoteke ili naslov dokumenta…', 'File name or document title…')}
          value={search}
          onChange={(e) => reset(setSearch)(e.target.value)}
        />
        <div className="filters__user">
          <UserPicker
            label={t('Učitao', 'Uploaded by')}
            value={user}
            onChange={reset(setUser)}
            placeholder={t('Bilo tko…', 'Anyone…')}
          />
        </div>
        <FilterSelect
          label={t('Veličina', 'Size')}
          value={minBytes}
          onChange={reset(setMinBytes)}
          options={[
            ['', t('Bilo koja veličina', 'Any size')],
            ['102400', t('Veće od 100 KB', 'Over 100 KB')],
            ['1048576', t('Veće od 1 MB', 'Over 1 MB')],
            ['10485760', t('Veće od 10 MB', 'Over 10 MB')],
          ]}
        />
        <FilterSelect
          label={t('Redoslijed', 'Order')}
          value={sort}
          onChange={reset(setSort)}
          options={[
            ['newest', t('Najnovije', 'Newest')],
            ['oldest', t('Najstarije', 'Oldest')],
            ['largest', t('Najveće', 'Largest')],
            ['smallest', t('Najmanje', 'Smallest')],
            ['name', t('Ime', 'Name')],
          ]}
        />
        {documentChip}
      </div>

      <QueryView query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title={t('Nema datoteka.', 'No files.')} />
          ) : (
            <>
              <p className="muted small">
                {t(
                  `Odgovara filterima: ${data.total} datoteka, ukupno ${formatBytes(data.totalBytes)}.`,
                  `Matching: ${data.total} files, ${formatBytes(data.totalBytes)} in total.`,
                )}
              </p>
              <div className="table-wrap">
                <table className="table admin-table">
                  <thead>
                    <tr>
                      <th>{t('Datoteka', 'File')}</th>
                      <th>{t('Vrsta', 'Kind')}</th>
                      <th className="num">{t('Veličina', 'Size')}</th>
                      <th>{t('Dokument', 'Document')}</th>
                      <th>{t('Učitao', 'Uploaded by')}</th>
                      <th>{t('Datum', 'Date')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((f) => (
                      <FileRow key={f.id} f={f} />
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                onPage={setPage}
                onPageSize={(n) => {
                  setPageSize(n);
                  setPage(1);
                }}
              />
            </>
          )
        }
      </QueryView>
    </section>
  );
}

function FileRow({ f }: { f: AdminFile }) {
  const { t, lang } = useI18n();
  const kindLabel = useKindLabel();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const href = `/api/documents/${f.document.id}/files/${f.id}`;
  const remove = useMutation({
    mutationFn: () => api.delete(`/documents/${f.document.id}/files/${f.id}`),
    onSuccess: () => {
      toast.success(t('Datoteka je obrisana.', 'File deleted.'));
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: toast.error,
  });
  const ask = async () => {
    const ok = await confirm({
      title: t('Obrisati datoteku?', 'Delete file?'),
      message: t(
        `„${f.originalName}” nestaje iz dokumenta „${f.document.title}”. Ako je LaTeX koristi, kompajliranje će pasti.`,
        `"${f.originalName}" is removed from "${f.document.title}". If the LaTeX uses it, compiling will fail.`,
      ),
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (ok) remove.mutate();
  };
  return (
    <tr>
      <td>
        <a href={href} target="_blank" rel="noreferrer" className="admin-table__title">
          {f.originalName}
        </a>
        <div className="muted small">{f.mimeType}</div>
      </td>
      <td>{kindLabel(f.kind)}</td>
      <td className="num">{formatBytes(f.sizeBytes)}</td>
      <td>
        <Link to={`/mentor?scope=all&doc=${f.document.id}`}>{f.document.title}</Link>
        <div className="muted small">#{f.document.id}</div>
      </td>
      <td>
        <span className="row">
          <Avatar user={f.uploadedBy} size={22} /> {f.uploadedBy.displayName}
        </span>
      </td>
      <td className="small muted">{formatDateTime(f.createdAt, lang)}</td>
      <td>
        <div className="admin-table__actions">
          <a className="btn btn--ghost btn--sm" href={href} download={f.originalName}>
            {t('Preuzmi', 'Download')}
          </a>
          <Button
            size="sm"
            variant="danger"
            icon
            aria-label={t('Obriši', 'Delete')}
            title={t('Obriši', 'Delete')}
            loading={remove.isPending}
            onClick={() => void ask()}
          >
            <TrashIcon size={14} />
          </Button>
        </div>
      </td>
    </tr>
  );
}
