import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorText } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { TextField } from '../../ui/Field';
import { AuthCard } from './AuthCard';

export default function ForgotPasswordPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/forgot-password', { email });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title={t('Zaboravljena lozinka', 'Forgot password')}>
      {done ? (
        <p>
          {t(
            'Ako za tu adresu postoji račun, poslali smo poveznicu za novu lozinku.',
            'If an account exists for that address, we sent a link to set a new password.',
          )}
        </p>
      ) : (
        <form className="stack" onSubmit={(e) => void submit(e)}>
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          <TextField
            label="Email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" variant="primary" block loading={busy}>
            {t('Pošalji poveznicu', 'Send link')}
          </Button>
        </form>
      )}
      <div className="auth-links">
        <Link to="/login">{t('Natrag na prijavu', 'Back to sign in')}</Link>
      </div>
    </AuthCard>
  );
}
