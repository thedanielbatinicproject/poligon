import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import type { AdminDocument, AdminDocumentPage, DocumentStatus, PublicUser } from '@poligon/shared';
import { documentStatusSchema } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatBytes, formatDateTime, formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useDebounced } from '../../components/history/filters';
import { StatusBadge, useLabels } from '../../components/StatusBadge';
import { UserPicker } from '../../components/UserPicker';
import { Button } from '../../ui/Button';
import { FilterSelect } from '../../ui/FilterSelect';
import { Pager } from '../../ui/Pager';
import { EmptyState, QueryView } from '../../ui/states';
import { useDocumentTypes } from '../documents/DocumentsPage';

type Filters = {
  status: '' | DocumentStatus;
  typeId: string;
  language: '' | 'hr' | 'en';
  shared: '' | 'true' | 'false';
  graded: '' | 'true' | 'false';
  render: '' | 'none' | 'succeeded' | 'failed';
  sort: 'updated' | 'created' | 'title' | 'size' | 'files' | 'versions' | 'members';
  order: 'desc' | 'asc';
};
const NO_FILTERS: Filters = {
  status: '',
  typeId: '',
  language: '',
  shared: '',
  graded: '',
  render: '',
  sort: 'updated',
  order: 'desc',
};

/** A user given by id in the URL (e.g. from the users tab), resolved to a name. */
export function useUserFromParam(param: string) {
  const [params] = useSearchParams();
  const initial = Number(params.get(param)) || null;
  const [user, setUser] = useState<PublicUser | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(initial);
  const resolved = useQuery({
    queryKey: ['users', 'one', pendingId],
    queryFn: async () => (await api.get<{ user: PublicUser }>(`/users/${pendingId}`)).user,
    enabled: pendingId !== null && user === null,
  });
  const current = user ?? (pendingId !== null ? (resolved.data ?? null) : null);
  return {
    user: current,
    userId: user?.id ?? pendingId ?? undefined,
    setUser: (u: PublicUser | null) => {
      setUser(u);
      setPendingId(null);
    },
  };
}

export function DocumentsTab() {
  const { t, lang } = useI18n();
  const labels = useLabels();
  const types = useDocumentTypes();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [params] = useSearchParams();
  // Filters can arrive in the URL, e.g. from the overview ("?tab=documents&render=failed").
  const [f, setF] = useState<Filters>(() => {
    const fromUrl = { ...NO_FILTERS };
    for (const key of Object.keys(NO_FILTERS) as (keyof Filters)[]) {
      const v = params.get(key);
      if (v) (fromUrl as Record<string, string>)[key] = v;
    }
    return fromUrl;
  });
  const { user, userId, setUser } = useUserFromParam('userId');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const set = (patch: Partial<Filters>) => {
    setF((old) => ({ ...old, ...patch }));
    setPage(1);
  };

  const list = useQuery({
    queryKey: ['admin', 'documents', q, f, userId, page, pageSize],
    queryFn: () =>
      api.get<AdminDocumentPage>(`/admin/documents${qs({ q, ...f, userId, page, pageSize })}`),
    placeholderData: keepPreviousData,
  });
  const counts = list.data?.statusCounts;
  const total = counts ? Object.values(counts).reduce((a, n) => a + n, 0) : undefined;
  const filtered =
    search !== '' || userId !== undefined || JSON.stringify(f) !== JSON.stringify(NO_FILTERS);

  return (
    <section className="card stack">
      <div className="status-chips" role="group" aria-label="Status">
        <button
          type="button"
          className={`status-chip${f.status === '' ? ' status-chip--active' : ''}`}
          onClick={() => set({ status: '' })}
        >
          {t('Svi', 'All')} <span className="status-chip__n">{total ?? '…'}</span>
        </button>
        {documentStatusSchema.options.map((s) => (
          <button
            key={s}
            type="button"
            className={`status-chip status-chip--${s}${f.status === s ? ' status-chip--active' : ''}`}
            onClick={() => set({ status: f.status === s ? '' : s })}
          >
            {labels.status(s)} <span className="status-chip__n">{counts?.[s] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder={t('Naslov, sažetak, član ili #ID…', 'Title, abstract, member or #ID…')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <div className="filters__user">
          <UserPicker
            label={t('Član', 'Member')}
            value={user}
            onChange={(u) => {
              setUser(u);
              setPage(1);
            }}
            placeholder={t('Bilo koji član…', 'Any member…')}
          />
        </div>
      </div>
      <div className="filters">
        <FilterSelect
          label={t('Vrsta', 'Type')}
          value={f.typeId}
          onChange={(typeId) => set({ typeId })}
          options={[
            ['', t('Sve vrste', 'All types')],
            ...(types.data ?? []).map((ty): [string, string] => [String(ty.id), ty.name]),
          ]}
        />
        <FilterSelect
          label={t('Jezik', 'Language')}
          value={f.language}
          onChange={(language) => set({ language })}
          options={[
            ['', t('Svi jezici', 'All languages')],
            ['hr', 'Hrvatski'],
            ['en', 'English'],
          ]}
        />
        <FilterSelect
          label={t('Ocjena', 'Grade')}
          value={f.graded}
          onChange={(graded) => set({ graded })}
          options={[
            ['', t('Ocjena: sve', 'Grade: any')],
            ['true', t('Ocijenjeni', 'Graded')],
            ['false', t('Bez ocjene', 'Not graded')],
          ]}
        />
        <FilterSelect
          label="PDF"
          value={f.render}
          onChange={(render) => set({ render })}
          options={[
            ['', t('PDF: svi', 'PDF: any')],
            ['succeeded', t('Zadnje kompajliranje uspjelo', 'Last compile succeeded')],
            ['failed', t('Zadnje kompajliranje palo', 'Last compile failed')],
            ['none', t('Nikad kompajliran', 'Never compiled')],
          ]}
        />
        <FilterSelect
          label={t('Javni link', 'Public link')}
          value={f.shared}
          onChange={(shared) => set({ shared })}
          options={[
            ['', t('Javni link: svi', 'Public link: any')],
            ['true', t('Dijeljeni', 'Shared')],
            ['false', t('Nisu dijeljeni', 'Not shared')],
          ]}
        />
        <FilterSelect
          label={t('Redoslijed', 'Order')}
          value={f.sort}
          onChange={(sort) => set({ sort })}
          options={[
            ['updated', t('Zadnja izmjena', 'Last change')],
            ['created', t('Datum stvaranja', 'Created')],
            ['title', t('Naslov', 'Title')],
            ['size', t('Veličina datoteka', 'File size')],
            ['files', t('Broj datoteka', 'File count')],
            ['versions', t('Broj verzija', 'Version count')],
            ['members', t('Broj članova', 'Member count')],
          ]}
        />
        <FilterSelect
          label={t('Smjer', 'Direction')}
          value={f.order}
          onChange={(order) => set({ order })}
          options={[
            ['desc', t('Silazno', 'Descending')],
            ['asc', t('Uzlazno', 'Ascending')],
          ]}
        />
        {filtered && (
          <Button
            size="sm"
            variant="link"
            onClick={() => {
              setSearch('');
              setUser(null);
              setF(NO_FILTERS);
              setPage(1);
            }}
          >
            {t('Očisti filtere', 'Clear filters')}
          </Button>
        )}
      </div>

      <QueryView query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title={t('Nema dokumenata.', 'No documents.')} />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table admin-table">
                  <thead>
                    <tr>
                      <th>{t('Dokument', 'Document')}</th>
                      <th>Status</th>
                      <th>{t('Ljudi', 'People')}</th>
                      <th className="num">{t('Datoteke', 'Files')}</th>
                      <th className="num">{t('Verzije', 'Versions')}</th>
                      <th className="num">{t('Zadaci', 'Tasks')}</th>
                      <th>PDF</th>
                      <th>{t('Promijenjen', 'Changed')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((d) => (
                      <DocumentRow key={d.id} d={d} lang={lang} />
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

function names(users: PublicUser[]): string {
  return users.map((u) => u.displayName).join(', ');
}

function DocumentRow({ d, lang }: { d: AdminDocument; lang: 'hr' | 'en' }) {
  const { t } = useI18n();
  const render = d.render;
  return (
    <tr>
      <td>
        <Link to={`/documents/${d.id}`} className="admin-table__title">
          {d.title}
        </Link>
        <div className="muted small">
          #{d.id} · {d.type.name} · {d.language.toUpperCase()} ·{' '}
          {t(
            `${d.contentLength.toLocaleString()} znakova`,
            `${d.contentLength.toLocaleString()} chars`,
          )}
          {d.shared && (
            <>
              {' '}
              <span className="badge badge--info">{t('javni link', 'public link')}</span>
            </>
          )}
        </div>
      </td>
      <td>
        <StatusBadge status={d.status} />
        {d.grade !== null && (
          <div className="small">
            {t('ocjena', 'grade')} {d.grade}
          </div>
        )}
      </td>
      <td className="small">
        {d.owners.length > 0 && (
          <div>
            <span className="muted">{t('Vlasnik', 'Owner')}:</span> {names(d.owners)}
          </div>
        )}
        {d.mentors.length > 0 && (
          <div>
            <span className="muted">{t('Mentor', 'Mentor')}:</span> {names(d.mentors)}
          </div>
        )}
        {d.editors.length > 0 && (
          <div>
            <span className="muted">{t('Urednici', 'Editors')}:</span> {names(d.editors)}
          </div>
        )}
        <div className="muted">{t(`${d.memberCount} članova`, `${d.memberCount} members`)}</div>
      </td>
      <td className="num">
        {d.fileCount > 0 ? (
          <Link to={`/admin?tab=files&documentId=${d.id}`}>{d.fileCount}</Link>
        ) : (
          <span className="muted">0</span>
        )}
        {d.fileBytes > 0 && <div className="muted small">{formatBytes(d.fileBytes)}</div>}
      </td>
      <td className="num">
        {d.versionCount > 0 ? (
          <Link to={`/admin?tab=versions&documentId=${d.id}`}>{d.versionCount}</Link>
        ) : (
          <span className="muted">0</span>
        )}
      </td>
      <td className="num">{d.openTasks || <span className="muted">0</span>}</td>
      <td className="small">
        {render ? (
          <>
            <span
              className={`badge ${
                render.state === 'succeeded'
                  ? 'badge--success'
                  : render.state === 'failed'
                    ? 'badge--danger'
                    : 'badge--warning'
              }`}
            >
              {render.state === 'succeeded'
                ? t('uspjelo', 'ok')
                : render.state === 'failed'
                  ? t('palo', 'failed')
                  : t('radi', 'running')}
            </span>
            <div className="muted">
              {render.engine}
              {render.durationMs !== null && ` · ${(render.durationMs / 1000).toFixed(1)} s`}
            </div>
            {render.finishedAt && (
              <div className="muted" title={formatDateTime(render.finishedAt, lang)}>
                {formatRelative(render.finishedAt, lang)}
              </div>
            )}
          </>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td className="small" title={formatDateTime(d.updatedAt, lang)}>
        {formatRelative(d.updatedAt, lang)}
        <div className="muted">
          {t('stvoren', 'created')} {formatDateTime(d.createdAt, lang)}
        </div>
      </td>
      <td>
        <div className="admin-table__actions">
          <Link className="btn btn--ghost btn--sm" to={`/mentor?scope=all&doc=${d.id}`}>
            {t('Upravljaj', 'Manage')}
          </Link>
          <Link className="btn btn--ghost btn--sm" to={`/documents/${d.id}`}>
            {t('Editor', 'Editor')}
          </Link>
        </div>
      </td>
    </tr>
  );
}
