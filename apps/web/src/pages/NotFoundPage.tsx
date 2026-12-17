import { Link } from 'react-router';
import { useI18n } from '../lib/i18n';

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <main className="page">
      <div className="card state">
        <h1>404</h1>
        <p className="muted">{t('Ova stranica ne postoji.', 'This page does not exist.')}</p>
        <Link className="btn btn--primary" to="/">
          {t('Na početnu', 'Go home')}
        </Link>
      </div>
    </main>
  );
}
