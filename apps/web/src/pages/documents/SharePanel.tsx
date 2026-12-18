import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentDetail } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { can } from './useDocument';

/**
 * The public link to a document's latest PDF (no login needed). The owner and mentors turn it
 * on, replace it (the old link stops working) or turn it off.
 */
export function SharePanel({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const allowed = can(doc, 'share');
  const key = ['documents', 'share', doc.id];

  const share = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ token: string | null }>(`/documents/${doc.id}/share`),
    enabled: allowed,
  });

  const onDone = (message: string) => {
    toast.success(message);
    void queryClient.invalidateQueries({ queryKey: key });
    void queryClient.invalidateQueries({ queryKey: ['documents', 'history', doc.id] });
  };
  const enable = useMutation({
    mutationFn: () => api.post<{ token: string }>(`/documents/${doc.id}/share`),
    onSuccess: () => onDone(t('Link je spreman.', 'The link is ready.')),
    onError: toast.error,
  });
  const disable = useMutation({
    mutationFn: () => api.delete(`/documents/${doc.id}/share`),
    onSuccess: () => onDone(t('Dijeljenje je isključeno.', 'Sharing is off.')),
    onError: toast.error,
  });

  if (!allowed) return null;
  const token = share.data?.token ?? null;
  const url = token ? `${window.location.origin}/d/${token}` : null;

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('Link je kopiran.', 'Link copied.'));
    } catch {
      toast.error(new Error(t('Kopiranje nije uspjelo.', 'Could not copy.')));
    }
  };

  const renew = async () => {
    const ok = await confirm({
      title: t('Napraviti novi link?', 'Create a new link?'),
      message: t(
        'Stari link prestat će raditi. Tko ga ima, morat će dobiti novi.',
        'The old link stops working. Anyone who has it will need the new one.',
      ),
      confirmLabel: t('Novi link', 'New link'),
    });
    if (ok) enable.mutate();
  };

  const turnOff = async () => {
    const ok = await confirm({
      title: t('Isključiti dijeljenje?', 'Turn sharing off?'),
      message: t(
        'Link prestaje raditi odmah. Kasnije možeš napraviti novi.',
        'The link stops working at once. You can make a new one later.',
      ),
      confirmLabel: t('Isključi', 'Turn off'),
      danger: true,
    });
    if (ok) disable.mutate();
  };

  return (
    <section className="card stack">
      <h3>{t('Javni link na PDF', 'Public PDF link')}</h3>
      <p className="muted small">
        {t(
          'Svatko s linkom vidi zadnji napravljeni PDF, bez prijave. Izvor i komentari ostaju skriveni.',
          'Anyone with the link sees the latest built PDF, without signing in. Source and comments stay hidden.',
        )}
      </p>
      {share.isLoading ? (
        <p className="muted small">{t('Učitavanje…', 'Loading…')}</p>
      ) : url ? (
        <>
          <div className="share-link">
            <input
              className="input"
              readOnly
              value={url}
              aria-label={t('Javni link', 'Public link')}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button size="sm" onClick={() => void copy()}>
              {t('Kopiraj', 'Copy')}
            </Button>
            <a className="btn btn--ghost btn--sm" href={url} target="_blank" rel="noreferrer">
              {t('Otvori', 'Open')}
            </a>
          </div>
          <div className="row">
            <Button size="sm" loading={enable.isPending} onClick={() => void renew()}>
              {t('Novi link', 'New link')}
            </Button>
            <Button
              size="sm"
              variant="danger"
              loading={disable.isPending}
              onClick={() => void turnOff()}
            >
              {t('Isključi', 'Turn off')}
            </Button>
          </div>
        </>
      ) : (
        <div className="row">
          <Button variant="primary" loading={enable.isPending} onClick={() => enable.mutate()}>
            {t('Uključi dijeljenje', 'Turn sharing on')}
          </Button>
        </div>
      )}
    </section>
  );
}
