import { useQuery } from '@tanstack/react-query';
import type { AdminStats, SystemStatus } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useLabels } from '../../components/StatusBadge';
import { QueryView } from '../../ui/states';

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card stat">
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {sub && <span className="muted small">{sub}</span>}
    </div>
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
            <Stat label={t('Aktivne sesije', 'Active sessions')} value={s.activeSessions} />
            <Stat
              label={t('Datoteke', 'Files')}
              value={s.files.count}
              sub={formatBytes(s.files.bytes)}
            />
          </div>
        )}
      </QueryView>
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
