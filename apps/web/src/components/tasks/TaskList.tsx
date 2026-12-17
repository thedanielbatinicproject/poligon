import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Task } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/toast';

export function isOverdue(task: Task): boolean {
  return task.status === 'open' && !!task.dueAt && new Date(task.dueAt) < new Date();
}

export function TaskList({
  tasks,
  onOpen,
  showDocument = true,
}: {
  tasks: Task[];
  onOpen: (t: Task) => void;
  showDocument?: boolean;
}) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (task: Task) =>
      api.patch(`/tasks/${task.id}`, { status: task.status === 'open' ? 'closed' : 'open' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['tasks'] }),
    onError: toast.error,
  });

  return (
    <ul className="list task-list">
      {tasks.map((task) => (
        <li
          key={task.id}
          className={`list-item task-item${task.status === 'closed' ? ' is-done' : ''}`}
        >
          <input
            type="checkbox"
            className="task-item__check"
            checked={task.status === 'closed'}
            disabled={!task.permissions.setStatus || toggle.isPending}
            aria-label={t(`Završeno: ${task.title}`, `Done: ${task.title}`)}
            onChange={() => toggle.mutate(task)}
          />
          <button className="task-item__body list-item--button" onClick={() => onOpen(task)}>
            <span className="task-item__title">{task.title}</span>
            <span className="muted small">
              {task.dueAt ? (
                <span className={isOverdue(task) ? 'diag--error' : ''}>
                  {t('Rok', 'Due')}: {formatDateTime(task.dueAt, lang)}
                </span>
              ) : (
                <>{formatDateTime(task.startsAt, lang)}</>
              )}
              {task.assignedTo && <> · {task.assignedTo.displayName}</>}
              {showDocument && task.document && <> · {task.document.title}</>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
