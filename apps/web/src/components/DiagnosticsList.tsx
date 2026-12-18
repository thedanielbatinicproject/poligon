import type { Diagnostic } from '@poligon/shared';
import { useI18n } from '../lib/i18n';

export function DiagnosticsList({
  items,
  onSelect,
  canOpen = (file) => file === null,
}: {
  items: Diagnostic[];
  onSelect?: (line: number, file: string | null) => void;
  /** Files whose lines can be jumped to (by default only the main file). */
  canOpen?: (file: string | null) => boolean;
}) {
  const { t } = useI18n();
  if (!items.length) return null;
  const errors = items.filter((d) => d.severity === 'error').length;
  const warnings = items.filter((d) => d.severity === 'warning').length;
  return (
    <details className="diagnostics" open={errors > 0}>
      <summary>
        {errors > 0 && (
          <span className="badge badge--danger">{t(`${errors} greš.`, `${errors} err.`)}</span>
        )}{' '}
        {warnings > 0 && (
          <span className="badge badge--warning">
            {t(`${warnings} upoz.`, `${warnings} warn.`)}
          </span>
        )}{' '}
        <span className="muted small">{t('Poruke LaTeX-a', 'LaTeX messages')}</span>
      </summary>
      <ul>
        {items.map((d, i) => (
          <li key={i} className={`diag diag--${d.severity}`}>
            {d.line && onSelect && canOpen(d.file) ? (
              <button className="btn btn--link" onClick={() => onSelect(d.line!, d.file)}>
                {d.file ? `${d.file}:${d.line}` : `${t('redak', 'line')} ${d.line}`}
              </button>
            ) : d.line ? (
              <span className="muted">
                {d.file ?? ''}:{d.line}
              </span>
            ) : null}{' '}
            <span>{d.message}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
