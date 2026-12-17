import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CurrentUser, Language, UserSession } from '@poligon/shared';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useSession } from '../lib/session';
import { useTheme, type ThemeChoice } from '../lib/theme';
import { errorText, useToast } from '../lib/toast';
import { SessionsList } from '../components/SessionsList';
import { useLabels } from '../components/StatusBadge';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { SelectField, TextField } from '../ui/Field';
import { QueryView } from '../ui/states';

export default function ProfilePage() {
  const { t } = useI18n();
  const { user } = useSession();
  const labels = useLabels();
  if (!user) return null;
  return (
    <main className="page profile">
      <div className="page-head">
        <div className="row">
          <Avatar user={user} size={48} />
          <div>
            <h1>{user.displayName}</h1>
            <span className="muted">
              {user.email} · {labels.userRole(user.role)} ·{' '}
              {user.authMethod === 'google' ? 'Google' : t('lozinka', 'password')}
            </span>
          </div>
        </div>
      </div>
      <div className="profile__grid">
        <ProfileForm user={user} />
        <Preferences />
        {/* Google-only accounts have no password to change (#7). */}
        {user.hasLocalPassword ? <ChangePassword /> : <NoPassword />}
        <Sessions />
      </div>
    </main>
  );
}

function ProfileForm({ user }: { user: CurrentUser }) {
  const { t } = useI18n();
  const { setUser } = useSession();
  const toast = useToast();
  const [form, setForm] = useState({
    firstName: user.firstName,
    lastName: user.lastName,
    displayName: user.displayName === `${user.firstName} ${user.lastName}` ? '' : user.displayName,
  });
  const save = useMutation({
    mutationFn: () =>
      api.patch<{ user: CurrentUser }>('/users/me', {
        firstName: form.firstName,
        lastName: form.lastName,
        displayName: form.displayName.trim() || null,
      }),
    onSuccess: ({ user: next }) => {
      setUser(next);
      toast.success(t('Profil je spremljen.', 'Profile saved.'));
    },
    onError: toast.error,
  });
  return (
    <section className="card stack">
      <h2>{t('Profil', 'Profile')}</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="form-grid">
          <TextField
            label={t('Ime', 'First name')}
            required
            maxLength={100}
            value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })}
          />
          <TextField
            label={t('Prezime', 'Last name')}
            required
            maxLength={100}
            value={form.lastName}
            onChange={(e) => setForm({ ...form, lastName: e.target.value })}
          />
        </div>
        <TextField
          label={t('Prikazno ime (neobavezno)', 'Display name (optional)')}
          hint={t('Prikazuje se na kursoru i u porukama.', 'Shown on your cursor and in messages.')}
          maxLength={200}
          value={form.displayName}
          onChange={(e) => setForm({ ...form, displayName: e.target.value })}
        />
        <div className="form-actions">
          <Button type="submit" variant="primary" loading={save.isPending}>
            {t('Spremi', 'Save')}
          </Button>
        </div>
      </form>
    </section>
  );
}

function Preferences() {
  const { t, lang, setLang } = useI18n();
  const { setUser, user } = useSession();
  const { choice, setChoice } = useTheme();
  const toast = useToast();
  const changeLang = async (next: Language) => {
    setLang(next);
    try {
      const { user: updated } = await api.patch<{ user: CurrentUser }>('/users/me', {
        preferredLanguage: next,
      });
      setUser(updated);
    } catch (err) {
      toast.error(err);
    }
  };
  return (
    <section className="card stack">
      <h2>{t('Postavke', 'Preferences')}</h2>
      <SelectField
        label={t('Jezik sučelja', 'Interface language')}
        value={user?.preferredLanguage ?? lang}
        onChange={(e) => void changeLang(e.target.value as Language)}
      >
        <option value="hr">Hrvatski</option>
        <option value="en">English</option>
      </SelectField>
      <SelectField
        label={t('Tema', 'Theme')}
        value={choice}
        onChange={(e) => setChoice(e.target.value as ThemeChoice)}
      >
        <option value="auto">{t('Prema sustavu', 'Follow system')}</option>
        <option value="light">{t('Svijetla', 'Light')}</option>
        <option value="dark">{t('Tamna', 'Dark')}</option>
      </SelectField>
    </section>
  );
}

function ChangePassword() {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.newPassword !== form.repeat) {
      setError(t('Nove lozinke se ne podudaraju.', 'The new passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/change-password', {
        currentPassword: form.currentPassword,
        newPassword: form.newPassword,
      });
      setForm({ currentPassword: '', newPassword: '', repeat: '' });
      toast.success(
        t(
          'Lozinka je promijenjena; ostali uređaji su odjavljeni.',
          'Password changed; other devices were signed out.',
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ['users', 'me', 'sessions'] });
    } catch (err) {
      setError((err as { fields?: Record<string, string> }).fields?.newPassword ?? errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card stack">
      <h2>{t('Lozinka', 'Password')}</h2>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        <TextField
          label={t('Trenutna lozinka', 'Current password')}
          type="password"
          autoComplete="current-password"
          required
          value={form.currentPassword}
          onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
        />
        <TextField
          label={t('Nova lozinka', 'New password')}
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          hint={t('Najmanje 10 znakova.', 'At least 10 characters.')}
          value={form.newPassword}
          onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        />
        <TextField
          label={t('Ponovite novu lozinku', 'Repeat new password')}
          type="password"
          autoComplete="new-password"
          required
          value={form.repeat}
          onChange={(e) => setForm({ ...form, repeat: e.target.value })}
        />
        <div className="form-actions">
          <Button type="submit" variant="primary" loading={busy}>
            {t('Promijeni lozinku', 'Change password')}
          </Button>
        </div>
      </form>
    </section>
  );
}

function NoPassword() {
  const { t } = useI18n();
  return (
    <section className="card stack">
      <h2>{t('Lozinka', 'Password')}</h2>
      <p className="muted">
        {t(
          'Prijavljujete se Google računom pa ovdje nema lozinke za promjenu. Ako želite i prijavu lozinkom, upotrijebite „Zaboravljena lozinka” na stranici za prijavu.',
          'You sign in with Google, so there is no password to change here. To also sign in with a password, use “Forgot password” on the sign-in page.',
        )}
      </p>
    </section>
  );
}

function Sessions() {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = ['users', 'me', 'sessions'];
  const sessions = useQuery({
    queryKey: key,
    queryFn: async () => (await api.get<{ items: UserSession[] }>('/users/me/sessions')).items,
  });
  const revoke = useMutation({
    mutationFn: (s: UserSession | 'others') =>
      api.delete(s === 'others' ? '/users/me/sessions' : `/users/me/sessions/${s.id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: key }),
    onError: toast.error,
  });
  return (
    <section className="card stack profile__wide">
      <div className="row">
        <h2 className="grow">{t('Prijavljeni uređaji', 'Signed-in devices')}</h2>
        <Button size="sm" onClick={() => revoke.mutate('others')} loading={revoke.isPending}>
          {t('Odjavi sve ostale', 'Sign out all others')}
        </Button>
      </div>
      <QueryView query={sessions}>
        {(items) => (
          <SessionsList
            sessions={items}
            onRevoke={(s) => revoke.mutate(s)}
            busy={revoke.isPending}
          />
        )}
      </QueryView>
    </section>
  );
}
