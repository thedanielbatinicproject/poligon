import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { CurrentUser } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { errorText } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { TextField } from '../../ui/Field';
import { AuthCard, fieldErrors } from './AuthCard';

/** Both email links land here: finishing registration and resetting a forgotten password. */
export default function SetPasswordPage({ mode }: { mode: 'register' | 'reset' }) {
  const { t } = useI18n();
  const { setUser } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const title =
    mode === 'register'
      ? t('Dovršite registraciju', 'Finish registration')
      : t('Nova lozinka', 'New password');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== repeat) {
      setError(t('Lozinke se ne podudaraju.', 'Passwords do not match.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === 'register') {
        const { user } = await api.post<{ user: CurrentUser }>('/auth/complete-registration', {
          token,
          password,
        });
        setUser(user);
        navigate('/documents', { replace: true });
      } else {
        await api.post('/auth/reset-password', { token, password });
        setDone(true);
      }
    } catch (err) {
      setError(fieldErrors(err).password ?? errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthCard title={title}>
        <p>{t('Poveznica je neispravna ili nepotpuna.', 'The link is invalid or incomplete.')}</p>
      </AuthCard>
    );
  }
  if (done) {
    return (
      <AuthCard title={title}>
        <p>
          {t(
            'Lozinka je promijenjena. Sve druge prijave su odjavljene.',
            'Your password was changed. All other sessions were signed out.',
          )}
        </p>
        <Link className="btn btn--primary" to="/login">
          {t('Prijava', 'Sign in')}
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={title}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        <TextField
          label={t('Lozinka', 'Password')}
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          hint={t('Najmanje 10 znakova.', 'At least 10 characters.')}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <TextField
          label={t('Ponovite lozinku', 'Repeat password')}
          type="password"
          autoComplete="new-password"
          required
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
        <Button type="submit" variant="primary" block loading={busy}>
          {t('Spremi lozinku', 'Save password')}
        </Button>
      </form>
    </AuthCard>
  );
}
