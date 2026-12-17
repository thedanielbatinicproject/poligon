import { useI18n } from '../lib/i18n';

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="footer">
      <span>© {new Date().getFullYear()} Poligon</span>
      <span className="muted">
        {t('Suradničko uređivanje LaTeX dokumenata', 'Collaborative LaTeX documents')}
      </span>
      <a href="https://github.com/thedanielbatinicproject/poligon" target="_blank" rel="noreferrer">
        GitHub
      </a>
    </footer>
  );
}
