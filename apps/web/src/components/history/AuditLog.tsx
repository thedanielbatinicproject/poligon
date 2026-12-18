import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AuditPage, PublicUser } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Pager } from '../../ui/Pager';
import { QueryView } from '../../ui/states';
import { useLabels } from '../StatusBadge';
import { UserPicker } from '../UserPicker';
import {
  actionGroupLabel,
  actionLabel,
  describeMetadata,
  entityLabel,
  entryDocumentId,
} from './auditText';
import { dayEnd, dayStart, useDebounced } from './filters';

const ENTITY_TYPES = ['document', 'task', 'file', 'user', 'document_type', 'system'];

/**
 * The audit log with search, filters (action, user, object, dates), sorting and pages. Used
 * by the admin panel (whole log) and by a document (its own entries).
 */
export function AuditLog({
  endpoint,
  queryKey,
  wholeLog = false,
}: {
  /** API path that answers with an AuditPage, e.g. "/admin/audit". */
  endpoint: string;
  queryKey: unknown[];
  /** Whole log: filter by object type and id, link entries to their documents. */
  wholeLog?: boolean;
}) {
  const { t, lang } = useI18n();
  const labels = useLabels();
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const search = useDebounced(q.trim());
  const id = useDebounced(entityId.trim());

  const params = {
    q: search || undefined,
    action: action || undefined,
    userId: user?.id,
    entityType: entityType || undefined,
    entityId: /^\d+$/.test(id) ? Number(id) : undefined,
    from: dayStart(from),
    to: dayEnd(to),
    sort,
    page,
    pageSize,
  };
  const audit = useQuery({
    queryKey: [...queryKey, params],
    queryFn: () => api.get<AuditPage>(`${endpoint}${qs(params)}`),
    placeholderData: keepPreviousData,
  });

  const filtered =
    Boolean(q || action || user || entityType || entityId || from || to) || sort !== 'newest';
  const reset = () => {
    setQ('');
    setAction('');
    setUser(null);
    setEntityType('');
    setEntityId('');
    setFrom('');
    setTo('');
    setSort('newest');
    setPage(1);
  };
  /** Every filter change starts again from the first page. */
  const change =
    <V,>(set: (v: V) => void) =>
    (v: V) => {
      set(v);
      setPage(1);
    };

  const actions = audit.data?.actions ?? [];
  const groups = [...new Set(actions.map((a) => a.split('.')[0]!))];

  return (
    <div className="stack">
      <div className="history-filters">
        <input
          className="input history-filters__search"
          type="search"
          placeholder={t(
            'Pretraži: akcija, korisnik, naslov, detalji, #ID…',
            'Search: action, user, title, details, #ID…',
          )}
          value={q}
          onChange={(e) => change(setQ)(e.target.value)}
        />
        <label className="history-filter">
          <span>{t('Akcija', 'Action')}</span>
          <select
            className="select"
            value={action}
            onChange={(e) => change(setAction)(e.target.value)}
          >
            <option value="">{t('Sve akcije', 'All actions')}</option>
            {groups.map((g) => (
              <optgroup key={g} label={actionGroupLabel(g, t)}>
                <option value={`${g}.`}>
                  {t(`Sve: ${actionGroupLabel(g, t)}`, `All: ${actionGroupLabel(g, t)}`)}
                </option>
                {actions
                  .filter((a) => a.startsWith(`${g}.`))
                  .map((a) => (
                    <option key={a} value={a}>
                      {actionLabel(a, t)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="history-filter history-filter--user">
          <UserPicker
            label={t('Korisnik', 'User')}
            value={user}
            onChange={change(setUser)}
            placeholder={t('Bilo tko', 'Anyone')}
          />
        </div>
        {wholeLog && (
          <>
            <label className="history-filter">
              <span>{t('Objekt', 'Object')}</span>
              <select
                className="select"
                value={entityType}
                onChange={(e) => change(setEntityType)(e.target.value)}
              >
                <option value="">{t('Svi', 'All')}</option>
                {ENTITY_TYPES.map((e) => (
                  <option key={e} value={e}>
                    {entityLabel(e, t)}
                  </option>
                ))}
              </select>
            </label>
            <label className="history-filter history-filter--narrow">
              <span>ID</span>
              <input
                className="input"
                inputMode="numeric"
                value={entityId}
                onChange={(e) => change(setEntityId)(e.target.value.replace(/\D/g, ''))}
              />
            </label>
          </>
        )}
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
        {filtered && (
          <Button size="sm" variant="ghost" onClick={reset}>
            {t('Očisti filtere', 'Clear filters')}
          </Button>
        )}
      </div>

      <QueryView query={audit}>
        {(data) =>
          data.items.length === 0 ? (
            <p className="muted">
              {filtered
                ? t('Nema zapisa koji odgovaraju filterima.', 'No entries match the filters.')
                : t('Još nema zapisa.', 'No entries yet.')}
            </p>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table history-table">
                  <thead>
                    <tr>
                      <th>{t('Vrijeme', 'Time')}</th>
                      <th>{t('Korisnik', 'User')}</th>
                      <th>{t('Akcija', 'Action')}</th>
                      <th>{t('Objekt', 'Object')}</th>
                      <th>{t('Detalji', 'Details')}</th>
                      <th aria-label={t('Više', 'More')} />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((a) => {
                      const docId = entryDocumentId(a);
                      const expanded = open.has(a.id);
                      const details = describeMetadata(a, t, labels, data.userNames);
                      return (
                        <Fragment key={a.id}>
                          <tr>
                            <td className="nowrap muted">{formatDateTime(a.createdAt, lang)}</td>
                            <td>
                              {a.user ? (
                                <button
                                  type="button"
                                  className="link-button history-user"
                                  title={t('Prikaži samo ovog korisnika', 'Show only this user')}
                                  onClick={() => change(setUser)(a.user)}
                                >
                                  <Avatar user={a.user} size={22} />
                                  {a.user.displayName}
                                </button>
                              ) : (
                                <span className="muted">{t('sustav', 'system')}</span>
                              )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="link-button"
                                title={t('Prikaži samo ovu akciju', 'Show only this action')}
                                onClick={() => change(setAction)(a.action)}
                              >
                                {actionLabel(a.action, t)}
                              </button>
                            </td>
                            <td className="nowrap">
                              {entityLabel(a.entityType, t)}
                              {a.entityId !== null && ` #${a.entityId}`}
                              {wholeLog && docId !== null && a.entityType !== 'document' && (
                                <span className="muted small">
                                  {' '}
                                  · {t('dokument', 'document')} #{docId}
                                </span>
                              )}
                            </td>
                            <td className="history-details">
                              <div>
                                {details.map((d, i) => (
                                  <span key={i} className="history-chip">
                                    {d}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="nowrap">
                              {wholeLog && docId !== null && a.action !== 'document.delete' && (
                                <Link className="small" to={`/documents/${docId}`}>
                                  {t('Otvori', 'Open')}
                                </Link>
                              )}{' '}
                              <button
                                type="button"
                                className="link-button small"
                                aria-expanded={expanded}
                                onClick={() =>
                                  setOpen((s) => {
                                    const next = new Set(s);
                                    if (expanded) next.delete(a.id);
                                    else next.add(a.id);
                                    return next;
                                  })
                                }
                              >
                                {expanded ? t('Manje', 'Less') : t('Više', 'More')}
                              </button>
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="history-raw">
                              <td colSpan={6}>
                                <dl>
                                  <dt>{t('Kod akcije', 'Action code')}</dt>
                                  <dd>
                                    <code>{a.action}</code>
                                  </dd>
                                  <dt>{t('Zapis', 'Entry')}</dt>
                                  <dd>#{a.id}</dd>
                                  {a.user?.email && (
                                    <>
                                      <dt>Email</dt>
                                      <dd>{a.user.email}</dd>
                                    </>
                                  )}
                                  <dt>{t('Podaci', 'Data')}</dt>
                                  <dd>
                                    <pre>{JSON.stringify(a.metadata, null, 2)}</pre>
                                  </dd>
                                </dl>
                              </td>
                            </tr>
                          )}
                        </Fragment>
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
