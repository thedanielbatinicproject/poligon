import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { AdminActivity, AdminStats, SystemStatus } from '@poligon/shared';
import { FilterSelect } from '../../ui/FilterSelect';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useLabels } from '../../components/StatusBadge';
import { QueryView } from '../../ui/states';

function Stat({
  label,
  value,
  sub,
  to,
}: {
  label: string;
  value: string | number;
  sub?: string;
  /** Where clicking the tile leads (the list behind the number). */
  to?: string;
}) {
  const body = (
    <>
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {sub && <span className="muted small">{sub}</span>}
    </>
  );
  return to ? (
    <Link className="card stat stat--link" to={to}>
      {body}
    </Link>
  ) : (
    <div className="card stat">{body}</div>
  );
}

type Measure = Exclude<keyof AdminActivity['days'][number], 'day'>;

/** One measure per day as thin bars, with the exact number on hover. */
function ActivityCard() {
  const { t, lang } = useI18n();
  const [days, setDays] = useState<'14' | '30' | '90'>('30');
  const [measure, setMeasure] = useState<Measure>('events');
  const activity = useQuery({
    queryKey: ['admin', 'activity', days],
    queryFn: () => api.get<AdminActivity>(`/admin/activity?days=${days}`),
  });
  const measures: [Measure, string][] = [
    ['events', t('Zabilježene radnje', 'Logged actions')],
    ['versions', t('Spremljene verzije', 'Saved versions')],
    ['uploads', t('Učitane datoteke', 'Uploaded files')],
    ['messages', t('Poruke', 'Messages')],
    ['newDocuments', t('Novi dokumenti', 'New documents')],
    ['newUsers', t('Novi korisnici', 'New users')],
  ];
  const dayLabel = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === 'hr' ? 'hr-HR' : 'en-GB', {
      day: 'numeric',
      month: 'short',
    });

  return (
    <QueryView query={activity}>
      {(a) => {
        const values = a.days.map((d) => d[measure]);
        const max = Math.max(1, ...values);
        const sum = values.reduce((x, y) => x + y, 0);
        const busiest = a.days.reduce((best, d) => (d[measure] > best[measure] ? d : best));
        const label = measures.find(([m]) => m === measure)?.[1] ?? '';
        return (
          <div className="overview-grid">
            <section className="card stack">
              <div className="row">
                <h2 className="grow">{t('Aktivnost', 'Activity')}</h2>
                <FilterSelect
                  label={t('Mjera', 'Measure')}
                  value={measure}
                  onChange={setMeasure}
                  options={measures}
                />
                <FilterSelect
                  label={t('Razdoblje', 'Period')}
                  value={days}
                  onChange={setDays}
                  options={[
                    ['14', t('14 dana', '14 days')],
                    ['30', t('30 dana', '30 days')],
                    ['90', t('90 dana', '90 days')],
                  ]}
                />
              </div>
              <p className="muted small">
                {t(
                  `${label}: ukupno ${sum}, najviše ${busiest[measure]} (${dayLabel(busiest.day)}).`,
                  `${label}: ${sum} in total, at most ${busiest[measure]} (${dayLabel(busiest.day)}).`,
                )}
              </p>
              <div className="bars" role="img" aria-label={`${label}, ${sum}`}>
                <div className="bars__plot">
                  {a.days.map((d) => (
                    <div key={d.day} className="bars__slot" tabIndex={0}>
                      <div
                        className="bars__bar"
                        style={{ height: `${(d[measure] / max) * 100}%` }}
                      />
                      <span className="bars__tip" role="tooltip">
                        <strong>{d[measure]}</strong> · {dayLabel(d.day)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="bars__axis muted small">
                  <span>{dayLabel(a.days[0]!.day)}</span>
                  <span>
                    {t('maks.', 'max')} {max}
                  </span>
                  <span>{dayLabel(a.days[a.days.length - 1]!.day)}</span>
                </div>
              </div>
            </section>
            <div className="stack">
              <section className="card stack">
                <h2>{t('Kompajliranje', 'Compiling')}</h2>
                <dl className="kv">
                  <dt>{t('Uspjelo zadnji put', 'Last compile ok')}</dt>
                  <dd>
                    <Link to="/admin?tab=documents&render=succeeded">{a.renders.succeeded}</Link>
                  </dd>
                  <dt>{t('Palo zadnji put', 'Last compile failed')}</dt>
                  <dd>
                    {a.renders.failed > 0 ? (
                      <span className="badge badge--danger">{a.renders.failed}</span>
                    ) : (
                      0
                    )}
                  </dd>
                  <dt>{t('U redu / radi', 'Queued / running')}</dt>
                  <dd>
                    {a.renders.queued} / {a.renders.running}
                  </dd>
                  <dt>{t('Prosječno trajanje', 'Average time')}</dt>
                  <dd>
                    {a.renders.avgDurationMs !== null
                      ? `${(a.renders.avgDurationMs / 1000).toFixed(1)} s`
                      : '—'}
                  </dd>
                </dl>
              </section>
              <section className="card stack">
                <h2>{t('Najveći dokumenti', 'Largest documents')}</h2>
                {a.largestDocuments.length === 0 ? (
                  <p className="muted small">{t('Još nema datoteka.', 'No files yet.')}</p>
                ) : (
                  <ol className="ranked">
                    {a.largestDocuments.map((d) => (
                      <li key={d.id}>
                        <Link to={`/admin?tab=files&documentId=${d.id}`} className="grow">
                          {d.title}
                        </Link>
                        <span className="muted small">{formatBytes(d.bytes)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </div>
        );
      }}
    </QueryView>
  );
}

function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export function OverviewTab() {
  const { t } = useI18n();
  const labels = useLabels();
  const stats = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: () => api.get<AdminStats>('/admin/stats'),
  });
  const system = useQuery({
    queryKey: ['admin', 'system'],
    queryFn: () => api.get<SystemStatus>('/admin/system'),
    refetchInterval: 15_000,
  });

  return (
    <div className="stack">
      <QueryView query={stats}>
        {(s) => (
          <div className="stat-grid">
            <Stat
              to="/admin?tab=users"
              label={t('Korisnici', 'Users')}
              value={s.users.total}
              sub={Object.entries(s.users.byRole)
                .map(([r, n]) => `${labels.userRole(r as never)}: ${n}`)
                .join(' · ')}
            />
            <Stat
              label={t('Aktivni (30 dana)', 'Active (30 days)')}
              value={s.users.activeLast30Days}
              sub={t(`${s.users.disabled} onemogućenih`, `${s.users.disabled} disabled`)}
            />
            <Stat
              to="/admin?tab=documents"
              label={t('Dokumenti', 'Documents')}
              value={s.documents.total}
              sub={Object.entries(s.documents.byStatus)
                .filter(([, n]) => n > 0)
                .map(([st, n]) => `${labels.status(st as never)}: ${n}`)
                .join(' · ')}
            />
            <Stat
              label={t('Zadaci', 'Tasks')}
              value={s.tasks.open}
              sub={t(
                `otvoreno · ${s.tasks.overdue} kasni · ${s.tasks.closed} završeno`,
                `open · ${s.tasks.overdue} overdue · ${s.tasks.closed} done`,
              )}
            />
            <Stat label={t('Poruke (7 dana)', 'Messages (7 days)')} value={s.messagesLast7Days} />
            <Stat
              to="/admin?tab=sessions"
              label={t('Aktivne sesije', 'Active sessions')}
              value={s.activeSessions}
            />
            <Stat
              to="/admin?tab=files"
              label={t('Datoteke', 'Files')}
              value={s.files.count}
              sub={formatBytes(s.files.bytes)}
            />
          </div>
        )}
      </QueryView>
      <ActivityCard />
      <QueryView query={system}>
        {(s) => (
          <section className="card stack">
            <h2>{t('Sustav', 'System')}</h2>
            <dl className="kv">
              <dt>{t('Verzija', 'Version')}</dt>
              <dd>{s.version}</dd>
              <dt>Node.js</dt>
              <dd>{s.nodeVersion}</dd>
              <dt>{t('Radi', 'Uptime')}</dt>
              <dd>{uptime(s.uptimeSeconds)}</dd>
              <dt>{t('Memorija', 'Memory')}</dt>
              <dd>{formatBytes(s.memoryRssBytes)}</dd>
              <dt>PostgreSQL</dt>
              <dd>
                {s.database.serverVersion} · {formatBytes(s.database.sizeBytes)}
              </dd>
              <dt>{t('Pohrana', 'Storage')}</dt>
              <dd>
                {formatBytes(s.storage.usedBytes)} · {t('slobodno na disku', 'free on disk')}{' '}
                {formatBytes(s.storage.diskFreeBytes)} / {formatBytes(s.storage.diskTotalBytes)}
                {s.storage.diskTotalBytes > 0 &&
                  s.storage.diskFreeBytes / s.storage.diskTotalBytes < 0.1 && (
                    <span className="badge badge--danger">
                      {t('Disk je gotovo pun', 'Disk almost full')}
                    </span>
                  )}
              </dd>
              <dt>LaTeX</dt>
              <dd>
                {s.render ? (
                  <>
                    <span
                      className={`badge ${s.render.available ? 'badge--success' : 'badge--danger'}`}
                    >
                      {s.render.available
                        ? t('dostupan', 'available')
                        : t('nedostupan', 'unavailable')}
                    </span>{' '}
                    {s.render.engine} · {t('u redu', 'queued')} {s.render.queued} ·{' '}
                    {t('radi', 'running')} {s.render.running}/{s.render.concurrency}
                    {s.render.lastError && (
                      <div className="diag--error small">{s.render.lastError}</div>
                    )}
                  </>
                ) : (
                  '—'
                )}
              </dd>
            </dl>
          </section>
        )}
      </QueryView>
    </div>
  );
}
