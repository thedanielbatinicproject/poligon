import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuditEntry, Page } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { QueryView } from '../../ui/states';
import { Pager } from '../documents/DocumentsPage';

export function AuditTab() {
  const { t, lang } = useI18n();
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const audit = useQuery({
    queryKey: ['admin', 'audit', action, entityType, page],
    queryFn: () =>
      api.get<Page<AuditEntry>>(
        `/admin/audit${qs({ action: action.trim(), entityType, page, pageSize: 50 })}`,
      ),
    placeholderData: keepPreviousData,
  });
  return (
    <section className="card stack">
      <div className="filters">
        <input
          className="input"
          placeholder={t(
            'Akcija, npr. document. ili auth.login',
            'Action, e.g. document. or auth.login',
          )}
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        />
        <select
          className="select select--inline"
          aria-label={t('Vrsta zapisa', 'Entity type')}
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('Sve', 'All')}</option>
          <option value="user">user</option>
          <option value="document">document</option>
          <option value="document_type">document_type</option>
          <option value="task">task</option>
          <option value="file">file</option>
          <option value="version">version</option>
        </select>
      </div>
      <QueryView query={audit}>
        {(data) => (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('Vrijeme', 'Time')}</th>
                    <th>{t('Korisnik', 'User')}</th>
                    <th>{t('Akcija', 'Action')}</th>
                    <th>{t('Objekt', 'Entity')}</th>
                    <th>{t('Detalji', 'Details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((a) => (
                    <tr key={a.id}>
                      <td className="nowrap muted">{formatDateTime(a.createdAt, lang)}</td>
                      <td>{a.user?.displayName ?? '—'}</td>
                      <td>
                        <code>{a.action}</code>
                      </td>
                      <td className="muted">
                        {a.entityType}
                        {a.entityId !== null && ` #${a.entityId}`}
                      </td>
                      <td className="muted small mono-wrap">
                        {a.metadata ? JSON.stringify(a.metadata) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </>
        )}
      </QueryView>
    </section>
  );
}
