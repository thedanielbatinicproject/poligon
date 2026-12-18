import { useI18n } from '../lib/i18n';
import { Button } from './Button';

/** Page numbers to show: the first, the last, and a window around the current page. */
function pageList(page: number, pages: number): (number | '…')[] {
  const wanted = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2]);
  const sorted = [...wanted].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out: (number | '…')[] = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (typeof last === 'number' && p - last > 1) out.push('…');
    out.push(p);
  }
  return out;
}

/**
 * Pages of a list: where you are ("51–100 of 775"), numbered pages and, when `onPageSize` is
 * given, how many rows a page shows.
 */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  pageSizes = [25, 50, 100, 200],
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
  onPageSize?: (size: number) => void;
  pageSizes?: number[];
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  if (pages <= 1 && !onPageSize) return null;
  return (
    <nav className="pager" aria-label={t('Stranice', 'Pages')}>
      <span className="muted small pager__range">
        {t(`${from}–${to} od ${total}`, `${from}–${to} of ${total}`)}
      </span>
      {pages > 1 && (
        <div className="pager__pages">
          <Button
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            aria-label={t('Prethodna', 'Previous')}
          >
            ‹
          </Button>
          {pageList(page, pages).map((p, i) =>
            p === '…' ? (
              <span key={`gap-${i}`} className="muted small">
                …
              </span>
            ) : (
              <Button
                key={p}
                size="sm"
                variant={p === page ? 'primary' : undefined}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => onPage(p)}
              >
                {p}
              </Button>
            ),
          )}
          <Button
            size="sm"
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
            aria-label={t('Sljedeća', 'Next')}
          >
            ›
          </Button>
        </div>
      )}
      {onPageSize && (
        <label className="muted small pager__size">
          {t('Po stranici', 'Per page')}
          <select
            className="select select--inline select--sm"
            value={pageSize}
            onChange={(e) => onPageSize(Number(e.target.value))}
          >
            {pageSizes.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
    </nav>
  );
}
