import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminSession } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatDateTime, formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { describeAgent } from '../../components/SessionsList';
import { useLabels } from '../../components/StatusBadge';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { FilterSelect } from '../../ui/FilterSelect';
import { EmptyState, QueryView } from '../../ui/states';

type Sort = 'lastSeen' | 'created' | 'user' | 'expires';

export function SessionsTab() {
  const { t, lang } = useI18n();
  const labels = useLabels();
  const { user: me } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('lastSeen');
  const [idle, setIdle] = useState<'' | 'hour' | 'day' | 'week'>('');
  const sessions = useQuery({
    queryKey: ['admin', 'sessions'],
    queryFn: async () => (await api.get<{ items: AdminSession[] }>('/admin/sessions')).items,
    refetchInterval: 30_000,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'sessions'] });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/sessions/${id}`),
    onSuccess: refresh,
    onError: toast.error,
  });
  const revokeUser = useMutation({
    mutationFn: (userId: number) => api.delete(`/admin/users/${userId}/sessions`),
    onSuccess: () => {
      toast.success(t('Korisnik je odjavljen sa svih uređaja.', 'User signed out everywhere.'));
      refresh();
    },
    onError: toast.error,
  });

  const shown = useMemo(() => {
    const items = sessions.data ?? [];
    const needle = search.trim().toLowerCase();
    const idleMs = { '': 0, hour: 3600e3, day: 86400e3, week: 7 * 86400e3 }[idle];
    // Measured from when the list was loaded (refreshed every 30 s).
    const now = sessions.dataUpdatedAt;
    const out = items.filter((s) => {
      if (idleMs && now - new Date(s.lastSeenAt).getTime() < idleMs) return false;
      if (!needle) return true;
      return [s.user.displayName, s.user.email, s.ipAddress, describeAgent(s.userAgent)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    });
    const key: Record<Sort, (s: AdminSession) => string | number> = {
      lastSeen: (s) => -new Date(s.lastSeenAt).getTime(),
      created: (s) => -new Date(s.createdAt).getTime(),
      expires: (s) => new Date(s.expiresAt).getTime(),
      user: (s) => s.user.displayName.toLowerCase(),
    };
    return out.sort((a, b) => {
      const x = key[sort](a);
      const y = key[sort](b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }, [sessions.data, sessions.dataUpdatedAt, search, sort, idle]);

  const userCount = new Set((sessions.data ?? []).map((s) => s.user.id)).size;

  const signOutUser = async (s: AdminSession) => {
    const ok = await confirm({
      title: t('Odjaviti korisnika svugdje?', 'Sign the user out everywhere?'),
      message: t(
        `${s.user.displayName} bit će odjavljen sa svih uređaja.`,
        `${s.user.displayName} will be signed out on every device.`,
      ),
      confirmLabel: t('Odjavi svugdje', 'Sign out everywhere'),
      danger: true,
    });
    if (ok) revokeUser.mutate(s.user.id);
  };

  return (
    <section className="card stack">
      <div className="row">
        <h2 className="grow">{t('Aktivne sesije', 'Active sessions')}</h2>
        {sessions.data && (
          <span className="muted small">
            {t(
              `${sessions.data.length} sesija · ${userCount} korisnika`,
              `${sessions.data.length} sessions · ${userCount} users`,
            )}
          </span>
        )}
        <Button size="sm" onClick={refresh}>
          {t('Osvježi', 'Refresh')}
        </Button>
      </div>
      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder={t('Korisnik, email, IP ili uređaj…', 'User, email, IP or device…')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <FilterSelect
          label={t('Neaktivnost', 'Idle')}
          value={idle}
          onChange={setIdle}
          options={[
            ['', t('Sve sesije', 'All sessions')],
            ['hour', t('Neaktivne 1+ sat', 'Idle 1+ hour')],
            ['day', t('Neaktivne 1+ dan', 'Idle 1+ day')],
            ['week', t('Neaktivne 7+ dana', 'Idle 7+ days')],
          ]}
        />
        <FilterSelect
          label={t('Redoslijed', 'Order')}
          value={sort}
          onChange={setSort}
          options={[
            ['lastSeen', t('Zadnja aktivnost', 'Last active')],
            ['created', t('Prijava', 'Signed in')],
            ['expires', t('Istječe', 'Expires')],
            ['user', t('Korisnik', 'User')],
          ]}
        />
      </div>
      <QueryView query={sessions}>
        {() =>
          shown.length === 0 ? (
            <EmptyState title={t('Nema sesija.', 'No sessions.')} />
          ) : (
            <div className="table-wrap">
              <table className="table admin-table">
                <thead>
                  <tr>
                    <th>{t('Korisnik', 'User')}</th>
                    <th>{t('Uređaj', 'Device')}</th>
                    <th>IP</th>
                    <th>{t('Prijava', 'Signed in')}</th>
                    <th>{t('Zadnja aktivnost', 'Last active')}</th>
                    <th>{t('Istječe', 'Expires')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <span className="row">
                          <Avatar user={s.user} size={24} />
                          <span>
                            {s.user.displayName}
                            <div className="muted small">
                              {labels.userRole(s.user.role)}
                              {s.user.email && ` · ${s.user.email}`}
                            </div>
                          </span>
                        </span>
                      </td>
                      <td>
                        {describeAgent(s.userAgent)}{' '}
                        {s.current && (
                          <span className="badge badge--success">{t('vi', 'you')}</span>
                        )}
                      </td>
                      <td className="muted">{s.ipAddress ?? '—'}</td>
                      <td className="muted small">{formatDateTime(s.createdAt, lang)}</td>
                      <td className="small" title={formatDateTime(s.lastSeenAt, lang)}>
                        {formatRelative(s.lastSeenAt, lang)}
                      </td>
                      <td className="muted small">{formatDateTime(s.expiresAt, lang)}</td>
                      <td>
                        <div className="admin-table__actions">
                          {!s.current && (
                            <Button
                              size="sm"
                              onClick={() => revoke.mutate(s.id)}
                              disabled={revoke.isPending}
                            >
                              {t('Odjavi', 'Sign out')}
                            </Button>
                          )}
                          {s.user.id !== me?.id && (
                            <Button
                              size="sm"
                              variant="link"
                              onClick={() => void signOutUser(s)}
                              disabled={revokeUser.isPending}
                            >
                              {t('Sve sesije korisnika', 'All of this user')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </QueryView>
    </section>
  );
}
