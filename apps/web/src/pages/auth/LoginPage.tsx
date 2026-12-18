import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { CurrentUser } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { errorText } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { TextField } from '../../ui/Field';
import { GoogleIcon } from '../../ui/icons';
import { AuthCard } from './AuthCard';

export default function LoginPage() {
  const { t } = useI18n();
  const { providers, setUser } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => googleError(params.get('error'), t));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.post<{ user: CurrentUser }>('/auth/login', { email, password });
      setUser(user);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title={t('Prijava', 'Sign in')}>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      {providers && (
        <>
          {providers.google ? (
            <a className="btn btn--ghost btn--block google-btn" href="/api/auth/google/login">
              <GoogleIcon /> {t('Prijava Google računom', 'Sign in with Google')}
            </a>
          ) : (
            <button
              type="button"
              className="btn btn--ghost btn--block google-btn"
              disabled
              title={t('Google prijava još nije uključena', 'Google sign-in is not enabled yet')}
            >
              <GoogleIcon /> {t('Prijava Google računom', 'Sign in with Google')}
            </button>
          )}
          <div className="divider-text">{t('ili', 'or')}</div>
        </>
      )}
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          label={t('Lozinka', 'Password')}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" variant="primary" block loading={busy}>
          {t('Prijavi se', 'Sign in')}
        </Button>
      </form>
      <div className="auth-links">
        <Link to="/forgot-password">{t('Zaboravljena lozinka?', 'Forgot password?')}</Link>
        {providers?.registration && (
          <Link to="/register">{t('Nemate račun? Registrirajte se', 'No account? Register')}</Link>
        )}
      </div>
    </AuthCard>
  );
}

function googleError(code: string | null, t: (hr: string, en: string) => string): string | null {
  if (!code) return null;
  if (code === 'account_disabled') return t('Račun je onemogućen.', 'This account is disabled.');
  return t(
    'Google prijava nije uspjela. Pokušajte ponovno.',
    'Google sign-in failed. Please try again.',
  );
}
