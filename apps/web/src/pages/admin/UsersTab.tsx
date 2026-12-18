import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminUser, Language, Page, UserRole, UserSession } from '@poligon/shared';
import { userRoleSchema } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { SessionsList } from '../../components/SessionsList';
import { useLabels } from '../../components/StatusBadge';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { SelectField, TextField } from '../../ui/Field';
import { Modal } from '../../ui/Modal';
import { Loading, QueryView } from '../../ui/states';
import { FilterSelect } from '../../ui/FilterSelect';
import { Pager } from '../../ui/Pager';

type Filters = {
  login: '' | 'password' | 'google' | 'none';
  verified: '' | 'true' | 'false';
  activity: '' | 'active' | 'inactive' | 'never';
  language: '' | Language;
  sort: 'newest' | 'oldest' | 'name' | 'email' | 'lastLogin' | 'documents';
};
const NO_FILTERS: Filters = { login: '', verified: '', activity: '', language: '', sort: 'newest' };

export function UsersTab() {
  const { t, lang } = useI18n();
  const labels = useLabels();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [role, setRole] = useState<UserRole | ''>('');
  const [disabled, setDisabled] = useState<'' | 'true' | 'false'>('');
  const [more, setMore] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkRole, setBulkRole] = useState<UserRole>('student');
  const [editing, setEditing] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const h = window.setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(h);
  }, [search]);

  const users = useQuery({
    queryKey: ['admin', 'users', q, role, disabled, more, page, pageSize],
    queryFn: () =>
      api.get<Page<AdminUser>>(`/admin/users${qs({ q, role, disabled, ...more, page, pageSize })}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });

  const bulk = useMutation({
    mutationFn: () =>
      api.post<{ updated: number }>('/admin/users/bulk-role', {
        userIds: [...selected],
        role: bulkRole,
      }),
    onSuccess: ({ updated }) => {
      toast.success(t(`Promijenjeno: ${updated}`, `Updated: ${updated}`));
      setSelected(new Set());
      refresh();
    },
    onError: toast.error,
  });

  const setFilter = (patch: Partial<Filters>) => {
    setMore((m) => ({ ...m, ...patch }));
    setPage(1);
  };
  const clearFilters = () => {
    setSearch('');
    setRole('');
    setDisabled('');
    setMore(NO_FILTERS);
    setPage(1);
  };

  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className="card stack">
      <div className="filters">
        <input
          className="input"
          type="search"
          placeholder={t('Ime ili email…', 'Name or email…')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="select select--inline"
          aria-label={t('Uloga', 'Role')}
          value={role}
          onChange={(e) => {
            setRole(e.target.value as UserRole | '');
            setPage(1);
          }}
        >
          <option value="">{t('Sve uloge', 'All roles')}</option>
          {userRoleSchema.options.map((r) => (
            <option key={r} value={r}>
              {labels.userRole(r)}
            </option>
          ))}
        </select>
        <select
          className="select select--inline"
          aria-label="Status"
          value={disabled}
          onChange={(e) => {
            setDisabled(e.target.value as '' | 'true' | 'false');
            setPage(1);
          }}
        >
          <option value="">{t('Svi', 'All')}</option>
          <option value="false">{t('Aktivni', 'Active')}</option>
          <option value="true">{t('Onemogućeni', 'Disabled')}</option>
        </select>
        <FilterSelect
          label={t('Način prijave', 'Sign-in method')}
          value={more.login}
          onChange={(login) => setFilter({ login })}
          options={[
            ['', t('Svi načini prijave', 'Any sign-in')],
            ['password', t('Lozinka', 'Password')],
            ['google', 'Google'],
            ['none', t('Bez prijave (pozvan)', 'None yet (invited)')],
          ]}
        />
        <FilterSelect
          label={t('Email', 'Email')}
          value={more.verified}
          onChange={(verified) => setFilter({ verified })}
          options={[
            ['', t('Email: svi', 'Email: all')],
            ['true', t('Potvrđen email', 'Verified email')],
            ['false', t('Nepotvrđen email', 'Unverified email')],
          ]}
        />
        <FilterSelect
          label={t('Aktivnost', 'Activity')}
          value={more.activity}
          onChange={(activity) => setFilter({ activity })}
          options={[
            ['', t('Bilo kad prijavljeni', 'Any activity')],
            ['active', t('Prijavljeni u 30 dana', 'Signed in within 30 days')],
            ['inactive', t('Neaktivni 30+ dana', 'Inactive 30+ days')],
            ['never', t('Nikad prijavljeni', 'Never signed in')],
          ]}
        />
        <FilterSelect
          label={t('Jezik', 'Language')}
          value={more.language}
          onChange={(language) => setFilter({ language })}
          options={[
            ['', t('Svi jezici', 'All languages')],
            ['hr', 'Hrvatski'],
            ['en', 'English'],
          ]}
        />
        <FilterSelect
          label={t('Redoslijed', 'Order')}
          value={more.sort}
          onChange={(sort) => setFilter({ sort })}
          options={[
            ['newest', t('Najnoviji', 'Newest')],
            ['oldest', t('Najstariji', 'Oldest')],
            ['name', t('Prezime', 'Last name')],
            ['email', 'Email'],
            ['lastLogin', t('Zadnja prijava', 'Last login')],
            ['documents', t('Broj dokumenata', 'Document count')],
          ]}
        />
        {(role || disabled || search || JSON.stringify(more) !== JSON.stringify(NO_FILTERS)) && (
          <Button size="sm" variant="link" onClick={clearFilters}>
            {t('Očisti filtere', 'Clear filters')}
          </Button>
        )}
        <span className="grow" />
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          {t('Novi korisnik', 'New user')}
        </Button>
      </div>
      {selected.size > 0 && (
        <div className="row bulk-bar">
          <span>{t(`Odabrano: ${selected.size}`, `Selected: ${selected.size}`)}</span>
          <select
            className="select select--inline"
            aria-label={t('Nova uloga', 'New role')}
            value={bulkRole}
            onChange={(e) => setBulkRole(e.target.value as UserRole)}
          >
            {userRoleSchema.options.map((r) => (
              <option key={r} value={r}>
                {labels.userRole(r)}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            loading={bulk.isPending}
            onClick={() => bulk.mutate()}
          >
            {t('Postavi ulogu', 'Set role')}
          </Button>
          <Button size="sm" variant="link" onClick={() => setSelected(new Set())}>
            {t('Poništi odabir', 'Clear selection')}
          </Button>
        </div>
      )}
      <QueryView query={users}>
        {(data) => (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>
                      <span className="sr-only">{t('Odaberi', 'Select')}</span>
                    </th>
                    <th>{t('Ime', 'Name')}</th>
                    <th>Email</th>
                    <th>{t('Uloga', 'Role')}</th>
                    <th>{t('Prijava', 'Sign-in')}</th>
                    <th className="num">{t('Dokumenti', 'Documents')}</th>
                    <th className="num">{t('Sesije', 'Sessions')}</th>
                    <th>{t('Registriran', 'Joined')}</th>
                    <th>{t('Zadnja prijava', 'Last login')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((u) => (
                    <tr key={u.id} className={u.disabled ? 'is-disabled' : ''}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={t(`Odaberi ${u.email}`, `Select ${u.email}`)}
                          checked={selected.has(u.id)}
                          onChange={() => toggle(u.id)}
                        />
                      </td>
                      <td>
                        <button className="btn btn--link" onClick={() => setEditing(u.id)}>
                          {u.displayName ?? `${u.firstName} ${u.lastName}`}
                        </button>
                        {u.disabled && (
                          <span className="badge badge--danger">{t('onemogućen', 'disabled')}</span>
                        )}
                        {!u.emailVerified && (
                          <span className="badge badge--warning">
                            {t('nepotvrđen', 'unverified')}
                          </span>
                        )}
                      </td>
                      <td className="muted">{u.email}</td>
                      <td>{labels.userRole(u.role)}</td>
                      <td className="muted small">
                        {[u.hasLocalPassword && t('lozinka', 'password'), u.hasGoogle && 'Google']
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </td>
                      <td className="num">
                        {u.documentCount > 0 ? (
                          <Link to={`/admin?tab=documents&userId=${u.id}`}>{u.documentCount}</Link>
                        ) : (
                          <span className="muted">0</span>
                        )}
                      </td>
                      <td className="num muted">{u.activeSessions}</td>
                      <td className="muted small">{formatDate(u.createdAt, lang)}</td>
                      <td className="muted small">
                        {u.lastLoginAt ? formatDateTime(u.lastLoginAt, lang) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={setPage}
              onPageSize={(n) => {
                setPageSize(n);
                setPage(1);
              }}
            />
          </>
        )}
      </QueryView>
      {editing !== null && (
        <EditUserModal id={editing} onClose={() => setEditing(null)} onChanged={refresh} />
      )}
      {creating && <CreateUserModal onClose={() => setCreating(false)} onCreated={refresh} />}
    </section>
  );
}

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useI18n();
  const labels = useLabels();
  const toast = useToast();
  const [form, setForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    role: 'student' as UserRole,
    sendInvite: true,
  });
  const create = useMutation({
    mutationFn: () => api.post('/admin/users', form),
    onSuccess: () => {
      toast.success(
        form.sendInvite
          ? t('Korisnik je dodan i pozvan emailom.', 'User added and invited by email.')
          : t('Korisnik je dodan.', 'User added.'),
      );
      onCreated();
      onClose();
    },
    onError: toast.error,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Novi korisnik', 'New user')}
      footer={
        <>
          <Button onClick={onClose}>{t('Odustani', 'Cancel')}</Button>
          <Button variant="primary" type="submit" form="create-user" loading={create.isPending}>
            {t('Dodaj', 'Add')}
          </Button>
        </>
      }
    >
      <form
        id="create-user"
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <TextField
          label="Email"
          type="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <div className="form-grid">
          <TextField
            label={t('Ime', 'First name')}
            required
            value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })}
          />
          <TextField
            label={t('Prezime', 'Last name')}
            required
            value={form.lastName}
            onChange={(e) => setForm({ ...form, lastName: e.target.value })}
          />
        </div>
        <SelectField
          label={t('Uloga', 'Role')}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
        >
          {userRoleSchema.options.map((r) => (
            <option key={r} value={r}>
              {labels.userRole(r)}
            </option>
          ))}
        </SelectField>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={form.sendInvite}
            onChange={(e) => setForm({ ...form, sendInvite: e.target.checked })}
          />
          {t('Pošalji poveznicu za postavljanje lozinke', 'Email a link to set a password')}
        </label>
      </form>
    </Modal>
  );
}

function EditUserModal({
  id,
  onClose,
  onChanged,
}: {
  id: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const { user: me } = useSession();
  const labels = useLabels();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const user = useQuery({
    queryKey: ['admin', 'user', id],
    queryFn: async () => (await api.get<{ user: AdminUser }>(`/admin/users/${id}`)).user,
  });
  const sessions = useQuery({
    queryKey: ['admin', 'user', id, 'sessions'],
    queryFn: async () =>
      (await api.get<{ items: UserSession[] }>(`/admin/users/${id}/sessions`)).items,
  });
  type Form = {
    email: string;
    firstName: string;
    lastName: string;
    displayName: string;
    role: UserRole;
    preferredLanguage: Language;
    disabled: boolean;
  };
  // Saved values, overlaid with whatever the admin has changed so far.
  const [edits, setForm] = useState<Partial<Form>>({});
  const u = user.data;
  const form: Form | null = u
    ? {
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        displayName: u.displayName ?? '',
        role: u.role,
        preferredLanguage: u.preferredLanguage,
        disabled: u.disabled,
        ...edits,
      }
    : null;

  const save = useMutation({
    mutationFn: () =>
      api.patch(`/admin/users/${id}`, { ...form!, displayName: form!.displayName.trim() || null }),
    onSuccess: () => {
      toast.success(t('Spremljeno.', 'Saved.'));
      onChanged();
      onClose();
    },
    onError: toast.error,
  });
  const action = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn();
      toast.success(success);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'user', id] });
    } catch (err) {
      toast.error(err);
    }
  };
  const del = async () => {
    const ok = await confirm({
      title: t('Obrisati korisnika?', 'Delete user?'),
      message: t(
        'Brisanje je trajno. Korisnik koji ima dokumente ili zapise ne može se obrisati – onemogućite ga.',
        'Deletion is permanent. A user with documents or history cannot be deleted – disable them instead.',
      ),
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/admin/users/${id}`);
      onChanged();
      onClose();
    } catch (err) {
      toast.error(err);
    }
  };
  const self = me?.id === id;

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={user.data ? user.data.email : t('Korisnik', 'User')}
      footer={
        <>
          {!self && (
            <Button variant="danger" onClick={() => void del()} className="mr-auto">
              {t('Obriši', 'Delete')}
            </Button>
          )}
          <Button onClick={onClose}>{t('Zatvori', 'Close')}</Button>
          <Button
            variant="primary"
            type="submit"
            form="edit-user"
            loading={save.isPending}
            disabled={!form}
          >
            {t('Spremi', 'Save')}
          </Button>
        </>
      }
    >
      {!form ? (
        <Loading />
      ) : (
        <div className="stack">
          <form
            id="edit-user"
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
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              />
              <TextField
                label={t('Prezime', 'Last name')}
                required
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              />
              <TextField
                label="Email"
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
              <TextField
                label={t('Prikazno ime', 'Display name')}
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              />
              <SelectField
                label={t('Uloga', 'Role')}
                value={form.role}
                disabled={self}
                onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}
              >
                {userRoleSchema.options.map((r) => (
                  <option key={r} value={r}>
                    {labels.userRole(r)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label={t('Jezik', 'Language')}
                value={form.preferredLanguage}
                onChange={(e) =>
                  setForm({ ...form, preferredLanguage: e.target.value as Language })
                }
              >
                <option value="hr">Hrvatski</option>
                <option value="en">English</option>
              </SelectField>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={form.disabled}
                disabled={self}
                onChange={(e) => setForm({ ...form, disabled: e.target.checked })}
              />
              {t(
                'Račun je onemogućen (odjavljuje sve sesije)',
                'Account disabled (signs out every session)',
              )}
            </label>
          </form>
          <div className="row">
            <Button
              size="sm"
              onClick={() =>
                void action(
                  () => api.post(`/admin/users/${id}/password-link`),
                  t('Poveznica je poslana.', 'Link sent.'),
                )
              }
            >
              {t('Pošalji poveznicu za lozinku', 'Send password link')}
            </Button>
            <Button
              size="sm"
              onClick={() =>
                void action(
                  () => api.delete(`/admin/users/${id}/sessions`),
                  t('Sve sesije su odjavljene.', 'All sessions signed out.'),
                )
              }
            >
              {t('Odjavi sve sesije', 'Sign out all sessions')}
            </Button>
          </div>
          <h3>{t('Sesije', 'Sessions')}</h3>
          <QueryView query={sessions}>
            {(items) =>
              items.length === 0 ? (
                <p className="muted">{t('Nema aktivnih sesija.', 'No active sessions.')}</p>
              ) : (
                <SessionsList
                  sessions={items}
                  onRevoke={(s) =>
                    void action(
                      () => api.delete(`/admin/users/${id}/sessions/${s.id}`),
                      t('Sesija je odjavljena.', 'Session signed out.'),
                    )
                  }
                />
              )
            }
          </QueryView>
        </div>
      )}
    </Modal>
  );
}
