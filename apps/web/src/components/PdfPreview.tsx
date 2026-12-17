import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n';

/** Shows a PDF blob in the browser's own viewer. */
export function PdfPreview({ blob, title }: { blob: Blob | null; title: string }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    // An object URL is an external resource: created and revoked together with the blob.

    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  if (!url) {
    return (
      <div className="pdf-empty muted">
        {t('PDF će se prikazati nakon kompajliranja.', 'The PDF appears here after compiling.')}
      </div>
    );
  }
  return <iframe className="pdf-frame" src={url} title={title} />;
}
