import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type {
  DocumentDetail,
  DocumentMember,
  DocumentStatus,
  Language,
  MemberRole,
  PublicUser,
} from '@poligon/shared';
import { assignableMemberRoles, documentStatusSchema, submitTransition } from '@poligon/shared';
import { api } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { AuditLog } from '../../components/history/AuditLog';
import { StatusHistory } from '../../components/history/StatusHistory';
import { StatusBadge, useLabels } from '../../components/StatusBadge';
import { UserPicker } from '../../components/UserPicker';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { Modal } from '../../ui/Modal';
import { SelectField, TextAreaField, TextField } from '../../ui/Field';
import { TrashIcon } from '../../ui/icons';
import { useDocumentTypes } from './DocumentsPage';
import { SharePanel } from './SharePanel';
import { can, docKey } from './useDocument';

export function DetailsPanel({ doc }: { doc: DocumentDetail }) {
  return (
    <div className="panel stack">
      {/* Remounted when the saved values change, so the form starts from them. */}
      <DetailsForm key={`${doc.title}|${doc.type.id}|${doc.language}|${doc.abstract}`} doc={doc} />
      <Workflow key={doc.grade ?? 'none'} doc={doc} />
      <Members doc={doc} />
      <SharePanel doc={doc} />
      <History doc={doc} />
      {can(doc, 'delete') && <DeleteDocument doc={doc} />}
    </div>
  );
}

function useDocMutation<T>(
  doc: DocumentDetail,
  fn: (input: T) => Promise<unknown>,
  success?: string,
) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      if (success) toast.success(success);
      void queryClient.invalidateQueries({ queryKey: docKey(doc.id) });
      void queryClient.invalidateQueries({ queryKey: ['documents', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['documents', 'history', doc.id] });
    },
    onError: toast.error,
  });
}

export function DetailsForm({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const types = useDocumentTypes();
  const editDetails = can(doc, 'edit_details');
  const editAbstract = can(doc, 'edit_abstract');
  const initial = () => ({
    title: doc.title,
    typeId: String(doc.type.id),
    language: doc.language,
    abstract: doc.abstract ?? '',
  });
  const [form, setForm] = useState(initial);
  const save = useDocMutation(
    doc,
    () => {
      const body: Record<string, unknown> = {};
      if (editDetails)
        Object.assign(body, {
          title: form.title,
          typeId: Number(form.typeId),
          language: form.language,
        });
      if (editAbstract) body.abstract = form.abstract.trim() || null;
      return api.patch(`/documents/${doc.id}`, body);
    },
    t('Spremljeno.', 'Saved.'),
  );

  const dirty = JSON.stringify(form) !== JSON.stringify(initial());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(undefined);
  };

  return (
    <section className="card stack">
      <h3>{t('Podaci', 'Details')}</h3>
      <form className="stack" onSubmit={submit}>
        <TextField
          label={t('Naslov', 'Title')}
          required
          maxLength={255}
          disabled={!editDetails}
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
        <div className="form-grid">
          <SelectField
            label={t('Vrsta', 'Type')}
            disabled={!editDetails}
            value={form.typeId}
            onChange={(e) => setForm({ ...form, typeId: e.target.value })}
          >
            {(types.data ?? [doc.type]).map((ty) => (
              <option key={ty.id} value={ty.id}>
                {ty.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('Jezik', 'Language')}
            disabled={!editDetails}
            value={form.language}
            onChange={(e) => setForm({ ...form, language: e.target.value as Language })}
          >
            <option value="hr">Hrvatski</option>
            <option value="en">English</option>
          </SelectField>
        </div>
        <TextAreaField
          label={t('Sažetak', 'Abstract')}
          rows={5}
          maxLength={5000}
          disabled={!editAbstract}
          value={form.abstract}
          onChange={(e) => setForm({ ...form, abstract: e.target.value })}
        />
        {(editDetails || editAbstract) && (
          <div className="form-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!dirty}
              loading={save.isPending}
            >
              {t('Spremi', 'Save')}
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}

export function Workflow({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const labels = useLabels();
  const confirm = useConfirm();
  const [grade, setGrade] = useState(doc.grade?.toString() ?? '');
  const setStatus = useDocMutation(
    doc,
    (status: DocumentStatus) => api.put(`/documents/${doc.id}/status`, { status }),
    t('Status je promijenjen.', 'Status changed.'),
  );
  const saveGrade = useDocMutation(
    doc,
    (value: number | null) => api.put(`/documents/${doc.id}/grade`, { grade: value }),
    t('Ocjena je spremljena.', 'Grade saved.'),
  );

  const next = submitTransition(doc.status);
  const canSubmit = can(doc, 'submit') && next !== null;
  const canChange = can(doc, 'change_status');
  const canGrade = can(doc, 'grade');
  if (!canSubmit && !canChange && !canGrade) return null;

  const submitOrWithdraw = async () => {
    if (!next) return;
    const submitting = next === 'submitted';
    const ok = await confirm({
      title: submitting
        ? t('Predati rad?', 'Submit the work?')
        : t('Povući predaju?', 'Withdraw the submission?'),
      message: submitting
        ? t(
            'Mentor će vidjeti da je rad predan. Predaju možete povući dok mentor ne započne pregled.',
            'Your mentor will see that the work is submitted. You can withdraw it until the review starts.',
          )
        : t('Rad se vraća u skicu.', 'The work goes back to draft.'),
    });
    if (ok) setStatus.mutate(next);
  };

  return (
    <section className="card stack">
      <h3>{t('Tijek rada', 'Workflow')}</h3>
      <div className="row">
        <span className="muted">{t('Trenutno', 'Current')}:</span>{' '}
        <StatusBadge status={doc.status} />
      </div>
      {canSubmit && !canChange && (
        <Button
          variant={next === 'submitted' ? 'primary' : 'ghost'}
          onClick={() => void submitOrWithdraw()}
          loading={setStatus.isPending}
        >
          {next === 'submitted'
            ? t('Predaj rad', 'Submit')
            : t('Povuci predaju', 'Withdraw submission')}
        </Button>
      )}
      {canChange && (
        <SelectField
          label={t('Promijeni status', 'Change status')}
          value={doc.status}
          onChange={(e) => setStatus.mutate(e.target.value as DocumentStatus)}
          disabled={setStatus.isPending}
        >
          {documentStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {labels.status(s)}
            </option>
          ))}
        </SelectField>
      )}
      {canGrade && (
        <form
          className="row row--end"
          onSubmit={(e) => {
            e.preventDefault();
            saveGrade.mutate(grade.trim() === '' ? null : Number(grade));
          }}
        >
          <TextField
            label={t('Ocjena (1–100)', 'Grade (1–100)')}
            type="number"
            min={1}
            max={100}
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
          />
          <Button type="submit" loading={saveGrade.isPending}>
            {t('Spremi ocjenu', 'Save grade')}
          </Button>
        </form>
      )}
    </section>
  );
}

export function Members({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const { user } = useSession();
  const labels = useLabels();
  const confirm = useConfirm();
  const assignable = assignableMemberRoles({ role: user!.role, memberRole: doc.myRole });
  const [picked, setPicked] = useState<PublicUser | null>(null);
  const [role, setRole] = useState<MemberRole>(
    assignable.includes('editor') ? 'editor' : (assignable[0] ?? 'viewer'),
  );

  const add = useDocMutation(
    doc,
    (input: { userId: number; role: MemberRole }) =>
      api.post(`/documents/${doc.id}/members`, input),
    t('Član je dodan.', 'Member added.'),
  );
  const change = useDocMutation(doc, (input: { userId: number; role: MemberRole }) =>
    api.put(`/documents/${doc.id}/members/${input.userId}`, { role: input.role }),
  );
  const remove = useDocMutation(
    doc,
    (userId: number) => api.delete(`/documents/${doc.id}/members/${userId}`),
    t('Član je uklonjen.', 'Member removed.'),
  );

  const removeMember = async (m: DocumentMember) => {
    const ok = await confirm({
      title: t('Ukloniti člana?', 'Remove member?'),
      message: t(
        `${m.user.displayName} više neće imati pristup dokumentu, a njegovi zadaci na dokumentu ostat će bez izvršitelja.`,
        `${m.user.displayName} will lose access, and their tasks on this document will be unassigned.`,
      ),
      confirmLabel: t('Ukloni', 'Remove'),
      danger: true,
    });
    if (ok) remove.mutate(m.user.id);
  };

  return (
    <section className="card stack">
      <h3>{t('Članovi', 'Members')}</h3>
      <ul className="list">
        {doc.members.map((m) => {
          const manageable = assignable.includes(m.role) && m.user.id !== user!.id;
          return (
            <li key={m.user.id} className="list-item">
              <Avatar user={m.user} size={28} />
              <span className="grow">
                {m.user.displayName}
                {m.user.email && <span className="muted small"> · {m.user.email}</span>}
              </span>
              {manageable ? (
                <>
                  <select
                    className="select select--inline"
                    aria-label={t('Uloga', 'Role')}
                    value={m.role}
                    onChange={(e) =>
                      change.mutate({ userId: m.user.id, role: e.target.value as MemberRole })
                    }
                  >
                    {assignable.map((r) => (
                      <option key={r} value={r}>
                        {labels.memberRole(r)}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    icon
                    variant="ghost"
                    aria-label={t('Ukloni', 'Remove')}
                    onClick={() => void removeMember(m)}
                  >
                    <TrashIcon size={14} />
                  </Button>
                </>
              ) : (
                <span className="badge badge--muted">{labels.memberRole(m.role)}</span>
              )}
            </li>
          );
        })}
      </ul>
      {assignable.length > 0 && (
        <form
          className="stack add-member"
          onSubmit={(e) => {
            e.preventDefault();
            if (!picked) return;
            add.mutate({ userId: picked.id, role }, { onSuccess: () => setPicked(null) });
          }}
        >
          <UserPicker
            label={t('Dodaj člana', 'Add member')}
            value={picked}
            onChange={setPicked}
            exclude={doc.members.map((m) => m.user.id)}
          />
          <div className="row">
            <select
              className="select select--inline"
              aria-label={t('Uloga', 'Role')}
              value={role}
              onChange={(e) => setRole(e.target.value as MemberRole)}
            >
              {assignable.map((r) => (
                <option key={r} value={r}>
                  {labels.memberRole(r)}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={!picked}
              loading={add.isPending}
            >
              {t('Dodaj', 'Add')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Status history and activity log open in a wide window: the side panel is too narrow. */
export function History({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<'status' | 'audit' | null>(null);
  return (
    <section className="card">
      <h3>{t('Povijest', 'History')}</h3>
      <div className="row">
        <Button size="sm" onClick={() => setOpen('status')}>
          {t('Povijest statusa', 'Status history')}
        </Button>
        {can(doc, 'view_audit') && (
          <Button size="sm" onClick={() => setOpen('audit')}>
            {t('Zapis aktivnosti', 'Activity log')}
          </Button>
        )}
      </div>
      <Modal
        open={open === 'status'}
        onClose={() => setOpen(null)}
        title={`${t('Povijest statusa', 'Status history')}: ${doc.title}`}
        full
      >
        {open === 'status' && <StatusHistory documentId={doc.id} />}
      </Modal>
      <Modal
        open={open === 'audit'}
        onClose={() => setOpen(null)}
        title={`${t('Zapis aktivnosti', 'Activity log')}: ${doc.title}`}
        full
      >
        {open === 'audit' && (
          <AuditLog
            endpoint={`/documents/${doc.id}/audit-log`}
            queryKey={['documents', 'audit', doc.id]}
          />
        )}
      </Modal>
    </section>
  );
}

export function DeleteDocument({
  doc,
  onDeleted,
}: {
  doc: DocumentDetail;
  /** Where to go afterwards; the documents list by default. */
  onDeleted?: () => void;
}) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const del = async () => {
    const ok = await confirm({
      title: t('Obrisati dokument?', 'Delete document?'),
      message: t(
        `„${doc.title}” bit će trajno obrisan zajedno s verzijama, datotekama i zadacima.`,
        `“${doc.title}” will be permanently deleted with its versions, files and tasks.`,
      ),
      confirmLabel: t('Obriši trajno', 'Delete permanently'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/documents/${doc.id}`);
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      if (onDeleted) onDeleted();
      else navigate('/documents', { replace: true });
    } catch (err) {
      toast.error(err);
    }
  };
  return (
    <section className="card danger-zone">
      <Button variant="danger" size="sm" onClick={() => void del()}>
        <TrashIcon size={14} /> {t('Obriši dokument', 'Delete document')}
      </Button>
    </section>
  );
}
