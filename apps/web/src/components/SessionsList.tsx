import type { UserSession } from '@poligon/shared';
import { formatDateTime } from '../lib/format';
import { useI18n } from '../lib/i18n';
import { Button } from '../ui/Button';

/** A short, readable description of a user agent string. */
export function describeAgent(ua: string | null): string {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Preglednik';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

export function SessionsList({
  sessions,
  onRevoke,
  busy,
}: {
  sessions: UserSession[];
  onRevoke: (s: UserSession) => void;
  busy?: boolean;
}) {
  const { t, lang } = useI18n();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('Uređaj', 'Device')}</th>
            <th>IP</th>
            <th>{t('Zadnja aktivnost', 'Last active')}</th>
            <th>
              <span className="sr-only">{t('Akcije', 'Actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td>
                {describeAgent(s.userAgent)}{' '}
                {s.current && <span className="badge badge--success">{t('ova', 'this one')}</span>}
              </td>
              <td className="muted">{s.ipAddress ?? '—'}</td>
              <td className="muted">{formatDateTime(s.lastSeenAt, lang)}</td>
              <td>
                {!s.current && (
                  <Button size="sm" disabled={busy} onClick={() => onRevoke(s)}>
                    {t('Odjavi', 'Sign out')}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
