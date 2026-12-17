import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminSession } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { describeAgent } from '../../components/SessionsList';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { QueryView } from '../../ui/states';

export function SessionsTab() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: ['admin', 'sessions'],
    queryFn: async () => (await api.get<{ items: AdminSession[] }>('/admin/sessions')).items,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/sessions/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'sessions'] }),
    onError: toast.error,
  });
  return (
    <section className="card stack">
      <h2>{t('Aktivne sesije', 'Active sessions')}</h2>
      <QueryView query={sessions}>
        {(items) => (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('Korisnik', 'User')}</th>
                  <th>{t('Uređaj', 'Device')}</th>
                  <th>IP</th>
                  <th>{t('Zadnja aktivnost', 'Last active')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="row">
                        <Avatar user={s.user} size={24} /> {s.user.displayName}
                      </span>
                    </td>
                    <td>
                      {describeAgent(s.userAgent)}{' '}
                      {s.current && <span className="badge badge--success">{t('vi', 'you')}</span>}
                    </td>
                    <td className="muted">{s.ipAddress ?? '—'}</td>
                    <td className="muted">{formatDateTime(s.lastSeenAt, lang)}</td>
                    <td>
                      {!s.current && (
                        <Button
                          size="sm"
                          onClick={() => revoke.mutate(s.id)}
                          disabled={revoke.isPending}
                        >
                          {t('Odjavi', 'Sign out')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryView>
    </section>
  );
}
