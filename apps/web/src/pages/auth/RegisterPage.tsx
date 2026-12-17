import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { errorText } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { TextField } from '../../ui/Field';
import { GoogleIcon } from '../../ui/icons';
import { AuthCard, fieldErrors } from './AuthCard';

export default function RegisterPage() {
  const { t } = useI18n();
  const { providers } = useSession();
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await api.post('/auth/register', form);
      setDone(true);
    } catch (err) {
      setError(errorText(err));
      setFields(fieldErrors(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthCard title={t('Provjerite email', 'Check your email')}>
        <p>
          {t(
            `Ako adresa ${form.email} još nema račun, poslali smo poveznicu za postavljanje lozinke. Poveznica vrijedi ograničeno vrijeme.`,
            `If ${form.email} does not have an account yet, we sent a link to set your password. The link expires after a while.`,
          )}
        </p>
        <Link to="/login">{t('Natrag na prijavu', 'Back to sign in')}</Link>
      </AuthCard>
    );
  }

  if (providers && !providers.registration) {
    return (
      <AuthCard title={t('Registracija', 'Register')}>
        <p>
          {t(
            'Registracija emailom trenutno nije otvorena.',
            'Email registration is currently closed.',
          )}
        </p>
        {providers.google && (
          <a className="btn btn--ghost btn--block google-btn" href="/api/auth/google/login">
            <GoogleIcon /> {t('Nastavi Google računom', 'Continue with Google')}
          </a>
        )}
      </AuthCard>
    );
  }

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <AuthCard title={t('Registracija', 'Register')}>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      {providers?.google && (
        <>
          <a className="btn btn--ghost btn--block google-btn" href="/api/auth/google/login">
            <GoogleIcon /> {t('Registracija Google računom', 'Sign up with Google')}
          </a>
          <div className="divider-text">{t('ili emailom', 'or with email')}</div>
        </>
      )}
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <div className="form-grid">
          <TextField
            label={t('Ime', 'First name')}
            required
            autoComplete="given-name"
            value={form.firstName}
            onChange={set('firstName')}
            error={fields.firstName}
          />
          <TextField
            label={t('Prezime', 'Last name')}
            required
            autoComplete="family-name"
            value={form.lastName}
            onChange={set('lastName')}
            error={fields.lastName}
          />
        </div>
        <TextField
          label="Email"
          type="email"
          required
          autoComplete="email"
          value={form.email}
          onChange={set('email')}
          error={fields.email}
        />
        <p className="muted small">
          {t(
            'Lozinku postavljate preko poveznice koju šaljemo na email, čime potvrđujete adresu.',
            'You set your password from the link we email you, which confirms the address.',
          )}
        </p>
        <Button type="submit" variant="primary" block loading={busy}>
          {t('Registriraj se', 'Register')}
        </Button>
      </form>
      <div className="auth-links">
        <Link to="/login">{t('Već imate račun? Prijava', 'Have an account? Sign in')}</Link>
      </div>
    </AuthCard>
  );
}
