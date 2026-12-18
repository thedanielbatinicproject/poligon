import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useI18n } from '../../lib/i18n';
import { useDocumentQuery } from '../documents/useDocument';

/**
 * A document filter that arrives in the URL (?documentId=12, from the documents tab), shown as
 * a removable chip with the document's title.
 */
export function useDocumentFromParam() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [documentId, setDocumentId] = useState<number | undefined>(
    Number(params.get('documentId')) || undefined,
  );
  const doc = useDocumentQuery(documentId ?? 0, documentId !== undefined);
  const documentChip =
    documentId === undefined ? null : (
      <span className="filter-chip">
        {t('Dokument', 'Document')}: {doc.data?.title ?? `#${documentId}`}
        <button
          type="button"
          aria-label={t('Ukloni filter dokumenta', 'Remove document filter')}
          onClick={() => setDocumentId(undefined)}
        >
          ×
        </button>
      </span>
    );
  return { documentId, documentChip };
}
