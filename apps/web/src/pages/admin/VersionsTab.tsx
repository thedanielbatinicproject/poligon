import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AdminVersion, Page } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { dayEnd, dayStart, useDebounced } from '../../components/history/filters';
import { UserPicker } from '../../components/UserPicker';
import { Avatar } from '../../ui/Avatar';
import { FilterSelect } from '../../ui/FilterSelect';
import { Pager } from '../../ui/Pager';
import { EmptyState, QueryView } from '../../ui/states';
import { useUserFromParam } from './DocumentsTab';
import { useDocumentFromParam } from './useDocumentParam';

/** Every saved version, across all documents, with its PDF when one was kept. */
export function VersionsTab() {
  const { t, lang } = useI18n();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [hasPdf, setHasPdf] = useState<'' | 'true' | 'false'>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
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

  const params = {
    q,
    hasPdf,
    from: dayStart(from),
    to: dayEnd(to),
    sort,
    userId,
    documentId,
    page,
    pageSize,
  };
  const list = useQuery({
    queryKey: ['admin', 'versions', params],
    queryFn: () => api.get<Page<AdminVersion>>(`/admin/versions${qs(params)}`),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="card stack">
      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder={t(
            'Oznaka verzije ili naslov dokumenta…',
            'Version label or document title…',
          )}
          value={search}
          onChange={(e) => reset(setSearch)(e.target.value)}
        />
        <div className="filters__user">
          <UserPicker
            label={t('Spremio', 'Saved by')}
            value={user}
            onChange={reset(setUser)}
            placeholder={t('Bilo tko…', 'Anyone…')}
          />
        </div>
      </div>
      <div className="filters">
        <FilterSelect
          label="PDF"
          value={hasPdf}
          onChange={reset(setHasPdf)}
          options={[
            ['', t('S PDF-om i bez', 'With or without PDF')],
            ['true', t('Samo s PDF-om', 'With PDF')],
            ['false', t('Bez PDF-a', 'Without PDF')],
          ]}
        />
        <label className="row small">
          {t('Od', 'From')}
          <input
            className="input input--sm"
            type="date"
            value={from}
            onChange={(e) => reset(setFrom)(e.target.value)}
          />
        </label>
        <label className="row small">
          {t('Do', 'To')}
          <input
            className="input input--sm"
            type="date"
            value={to}
            onChange={(e) => reset(setTo)(e.target.value)}
          />
        </label>
        <FilterSelect
          label={t('Redoslijed', 'Order')}
          value={sort}
          onChange={reset(setSort)}
          options={[
            ['newest', t('Najnovije', 'Newest')],
            ['oldest', t('Najstarije', 'Oldest')],
          ]}
        />
        {documentChip}
      </div>

      <QueryView query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState title={t('Nema verzija.', 'No versions.')} />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table admin-table">
                  <thead>
                    <tr>
                      <th>{t('Dokument', 'Document')}</th>
                      <th>{t('Verzija', 'Version')}</th>
                      <th>{t('Spremio', 'Saved by')}</th>
                      <th>{t('Datum', 'Date')}</th>
                      <th className="num">{t('Tekst', 'Text')}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((v) => (
                      <tr key={v.id}>
                        <td>
                          <Link to={`/mentor?scope=all&doc=${v.document.id}`}>
                            {v.document.title}
                          </Link>
                          <div className="muted small">#{v.document.id}</div>
                        </td>
                        <td>
                          <strong>v{v.versionNumber}</strong>
                          {v.label && <span> · {v.label}</span>}
                        </td>
                        <td>
                          <span className="row">
                            <Avatar user={v.createdBy} size={22} /> {v.createdBy.displayName}
                          </span>
                        </td>
                        <td className="small muted">{formatDateTime(v.createdAt, lang)}</td>
                        <td className="num small muted">
                          {t(
                            `${v.contentLength.toLocaleString()} znakova`,
                            `${v.contentLength.toLocaleString()} chars`,
                          )}
                        </td>
                        <td>
                          <div className="admin-table__actions">
                            {v.hasPdf ? (
                              <a
                                className="btn btn--ghost btn--sm"
                                href={`/api/documents/${v.document.id}/versions/${v.id}/pdf`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                PDF
                              </a>
                            ) : (
                              <span className="muted small">{t('bez PDF-a', 'no PDF')}</span>
                            )}
                            <Link
                              className="btn btn--ghost btn--sm"
                              to={`/documents/${v.document.id}`}
                            >
                              {t('Editor', 'Editor')}
                            </Link>
                          </div>
                        </td>
                      </tr>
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
