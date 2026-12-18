import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DocumentStatus, Page, PublicUser, StatusHistoryEntry } from '@poligon/shared';
import { documentStatusSchema } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Pager } from '../../ui/Pager';
import { QueryView } from '../../ui/states';
import { StatusBadge, useLabels } from '../StatusBadge';
import { UserPicker } from '../UserPicker';
import { dayEnd, dayStart } from './filters';

function duration(ms: number, t: (hr: string, en: string) => string): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return t(`${min} min`, `${min} min`);
  const h = Math.round(min / 60);
  if (h < 48) return t(`${h} h`, `${h} h`);
  const d = Math.round(h / 24);
  return t(`${d} dana`, `${d} days`);
}

/** A document's status changes: who, when, how long it stayed; filters and pages. */
export function StatusHistory({ documentId }: { documentId: number }) {
  const { t, lang } = useI18n();
  const labels = useLabels();
  const [status, setStatus] = useState<DocumentStatus | ''>('');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const params = {
    status: status || undefined,
    userId: user?.id,
    from: dayStart(from),
    to: dayEnd(to),
    sort,
    page,
    pageSize,
  };
  const history = useQuery({
    queryKey: ['documents', 'history', documentId, params],
    queryFn: () =>
      api.get<Page<StatusHistoryEntry>>(`/documents/${documentId}/status-history${qs(params)}`),
    placeholderData: keepPreviousData,
  });
  const filtered = Boolean(status || user || from || to);
  const change =
    <V,>(set: (v: V) => void) =>
    (v: V) => {
      set(v);
      setPage(1);
    };
  const reset = () => {
    setStatus('');
    setUser(null);
    setFrom('');
    setTo('');
    setSort('newest');
    setPage(1);
  };

  return (
    <div className="stack">
      <div className="history-filters">
        <label className="history-filter">
          <span>Status</span>
          <select
            className="select"
            value={status}
            onChange={(e) => change(setStatus)(e.target.value as DocumentStatus | '')}
          >
            <option value="">{t('Svi', 'All')}</option>
            {documentStatusSchema.options.map((s) => (
              <option key={s} value={s}>
                {labels.status(s)}
              </option>
            ))}
          </select>
        </label>
        <div className="history-filter history-filter--user">
          <UserPicker
            label={t('Promijenio', 'Changed by')}
            value={user}
            onChange={change(setUser)}
            placeholder={t('Bilo tko', 'Anyone')}
          />
        </div>
        <label className="history-filter">
          <span>{t('Od', 'From')}</span>
          <input
            className="input"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => change(setFrom)(e.target.value)}
          />
        </label>
        <label className="history-filter">
          <span>{t('Do', 'To')}</span>
          <input
            className="input"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => change(setTo)(e.target.value)}
          />
        </label>
        <label className="history-filter">
          <span>{t('Redoslijed', 'Order')}</span>
          <select
            className="select"
            value={sort}
            onChange={(e) => change(setSort)(e.target.value as 'newest' | 'oldest')}
          >
            <option value="newest">{t('Najnovije prvo', 'Newest first')}</option>
            <option value="oldest">{t('Najstarije prvo', 'Oldest first')}</option>
          </select>
        </label>
        {(filtered || sort !== 'newest') && (
          <Button size="sm" variant="ghost" onClick={reset}>
            {t('Očisti filtere', 'Clear filters')}
          </Button>
        )}
      </div>
      <QueryView query={history}>
        {(data) =>
          data.items.length === 0 ? (
            <p className="muted">
              {t('Nema promjena koje odgovaraju filterima.', 'No changes match the filters.')}
            </p>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table history-table">
                  <thead>
                    <tr>
                      <th>{t('Vrijeme', 'Time')}</th>
                      <th>Status</th>
                      <th>{t('Promijenio', 'Changed by')}</th>
                      {!filtered && <th>{t('Trajalo', 'Lasted')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((h, i) => {
                      // Without filters, consecutive rows are consecutive changes.
                      const next = sort === 'newest' ? data.items[i - 1] : data.items[i + 1];
                      const end = next
                        ? new Date(next.changedAt).getTime()
                        : (sort === 'newest' && data.page === 1) ||
                            (sort === 'oldest' && data.page * data.pageSize >= data.total)
                          ? Date.now()
                          : null;
                      return (
                        <tr key={h.id}>
                          <td className="nowrap muted">{formatDateTime(h.changedAt, lang)}</td>
                          <td>
                            <StatusBadge status={h.status} />
                          </td>
                          <td>
                            <span className="history-user">
                              <Avatar user={h.changedBy} size={22} />
                              {h.changedBy.displayName}
                            </span>
                          </td>
                          {!filtered && (
                            <td className="muted nowrap">
                              {end === null
                                ? '—'
                                : `${duration(end - new Date(h.changedAt).getTime(), t)}${
                                    next ? '' : t(' (trenutno)', ' (current)')
                                  }`}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pager
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                onPage={setPage}
                onPageSize={change(setPageSize)}
              />
            </>
          )
        }
      </QueryView>
    </div>
  );
}
