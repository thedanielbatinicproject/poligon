import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { errorText } from '../lib/toast';
import { useI18n } from '../lib/i18n';
import { Button } from './Button';

export function Spinner({ small, label }: { small?: boolean; label?: string }) {
  return (
    <span role="status" className="row">
      <span className={`spinner${small ? ' spinner--sm' : ''}`} aria-hidden="true" />
      {label ? <span className="muted small">{label}</span> : <span className="sr-only">…</span>}
    </span>
  );
}

export function Loading() {
  const { t } = useI18n();
  return (
    <div className="state">
      <Spinner label={t('Učitavanje…', 'Loading…')} />
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state">
      <div className="state__title">{title}</div>
      {children}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="state state--error" role="alert">
      <div className="state__title">{t('Nije uspjelo učitavanje', 'Could not load')}</div>
      <div>{errorText(error)}</div>
      {retry && (
        <Button size="sm" onClick={retry}>
          {t('Pokušaj ponovno', 'Try again')}
        </Button>
      )}
    </div>
  );
}

/** Loading → error → content, the same way on every page. */
export function QueryView<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  return <>{children(query.data)}</>;
}
