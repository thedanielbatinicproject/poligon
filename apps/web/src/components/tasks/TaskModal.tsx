import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { DocumentMember, PublicUser, Task, TaskStatus } from '@poligon/shared';
import { api } from '../../lib/api';
import { fromLocalInput, toLocalInput } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { Button } from '../../ui/Button';
import { useConfirm } from '../../ui/confirm';
import { SelectField, TextAreaField, TextField } from '../../ui/Field';
import { Modal } from '../../ui/Modal';
import { UserPicker } from '../UserPicker';

type Props = {
  open: boolean;
  onClose: () => void;
  /** Editing an existing task; otherwise a new one. */
  task?: Task | null;
  /** New task on this document (assignees are its members). */
  document?: { id: number; members: DocumentMember[] } | null;
  /** Prefill the start, e.g. the day clicked on the calendar. */
  defaultStart?: Date;
};

export function TaskModal({ open, onClose, task, document, defaultStart }: Props) {
  // Remount per task so the form starts from that task's values.
  if (!open) return null;
  return (
    <TaskForm
      key={task?.id ?? 'new'}
      onClose={onClose}
      task={task ?? null}
      document={document ?? null}
      defaultStart={defaultStart}
    />
  );
}

function TaskForm({
  onClose,
  task,
  document,
  defaultStart,
}: {
  onClose: () => void;
  task: Task | null;
  document: Props['document'];
  defaultStart?: Date;
}) {
  const { t } = useI18n();
  const { user } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const editable = !task || task.permissions.edit;
  const isDocTask = !!(task?.document ?? document);

  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [startsAt, setStartsAt] = useState(
    toLocalInput(task?.startsAt ?? (defaultStart ?? new Date()).toISOString()),
  );
  const [dueAt, setDueAt] = useState(toLocalInput(task?.dueAt));
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'open');
  const [assignee, setAssignee] = useState<PublicUser | null>(task?.assignedTo ?? null);
  const [error, setError] = useState<string | null>(null);

  const canAssignOthers = isDocTask || user?.role === 'mentor' || user?.role === 'admin';
  const members = document?.members ?? [];

  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    onClose();
  };

  const save = useMutation({
    mutationFn: async () => {
      const start = fromLocalInput(startsAt);
      const due = fromLocalInput(dueAt);
      if (start && due && new Date(due) < new Date(start)) {
        throw new Error(
          t('Rok ne može biti prije početka.', 'The due date cannot be before the start.'),
        );
      }
      if (task) {
        const body = editable
          ? {
              title,
              description: description.trim() || null,
              startsAt: start ?? undefined,
              dueAt: due,
              assignedTo: assignee?.id ?? null,
              status,
            }
          : { status };
        return api.patch(`/tasks/${task.id}`, body);
      }
      const body = {
        title,
        description: description.trim() || null,
        startsAt: start ?? undefined,
        dueAt: due,
        assignedTo: assignee?.id ?? null,
      };
      return api.post(document ? `/documents/${document.id}/tasks` : '/tasks', body);
    },
    onSuccess: done,
    onError: (err) => setError(err instanceof Error ? err.message : String(err)),
  });

  const remove = async () => {
    if (!task) return;
    const ok = await confirm({
      title: t('Obrisati zadatak?', 'Delete task?'),
      message: task.title,
      confirmLabel: t('Obriši', 'Delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/tasks/${task.id}`);
      done();
    } catch (err) {
      toast.error(err);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        task
          ? editable
            ? t('Uredi zadatak', 'Edit task')
            : task.title
          : t('Novi zadatak', 'New task')
      }
      footer={
        <>
          {task?.permissions.delete && (
            <Button variant="danger" onClick={() => void remove()} className="mr-auto">
              {t('Obriši', 'Delete')}
            </Button>
          )}
          <Button onClick={onClose}>{t('Odustani', 'Cancel')}</Button>
          {(editable || task?.permissions.setStatus) && (
            <Button variant="primary" type="submit" form="task-form" loading={save.isPending}>
              {t('Spremi', 'Save')}
            </Button>
          )}
        </>
      }
    >
      <form id="task-form" className="stack" onSubmit={submit}>
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        {task?.document && (
          <p className="muted small">
            {t('Dokument', 'Document')}:{' '}
            <Link to={`/documents/${task.document.id}`} onClick={onClose}>
              {task.document.title}
            </Link>
          </p>
        )}
        <TextField
          label={t('Naslov', 'Title')}
          required
          maxLength={200}
          disabled={!editable}
          autoFocus={editable}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <TextAreaField
          label={t('Opis', 'Description')}
          rows={4}
          maxLength={5000}
          disabled={!editable}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="form-grid">
          <TextField
            label={t('Početak', 'Start')}
            type="datetime-local"
            disabled={!editable}
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
          <TextField
            label={t('Rok (neobavezno)', 'Due (optional)')}
            type="datetime-local"
            disabled={!editable}
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
        </div>
        {editable &&
          canAssignOthers &&
          (isDocTask && members.length > 0 ? (
            <SelectField
              label={t('Izvršitelj', 'Assignee')}
              value={assignee?.id ?? ''}
              onChange={(e) =>
                setAssignee(members.find((m) => m.user.id === Number(e.target.value))?.user ?? null)
              }
            >
              <option value="">{t('Nitko', 'Nobody')}</option>
              {members.map((m) => (
                <option key={m.user.id} value={m.user.id}>
                  {m.user.displayName}
                </option>
              ))}
            </SelectField>
          ) : !isDocTask ? (
            <UserPicker
              label={t('Izvršitelj (neobavezno)', 'Assignee (optional)')}
              value={assignee}
              onChange={setAssignee}
            />
          ) : null)}
        {!editable && task?.assignedTo && (
          <p className="small">
            {t('Izvršitelj', 'Assignee')}: {task.assignedTo.displayName}
          </p>
        )}
        {task && (task.permissions.setStatus || editable) && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={status === 'closed'}
              onChange={(e) => setStatus(e.target.checked ? 'closed' : 'open')}
            />
            {t('Zadatak je završen', 'Task is done')}
          </label>
        )}
      </form>
    </Modal>
  );
}
