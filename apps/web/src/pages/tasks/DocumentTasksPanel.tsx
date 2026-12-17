import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DocumentDetail, Page, Task } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { TaskList } from '../../components/tasks/TaskList';
import { TaskModal } from '../../components/tasks/TaskModal';
import { Button } from '../../ui/Button';
import { PlusIcon } from '../../ui/icons';
import { EmptyState, QueryView } from '../../ui/states';
import { can } from '../documents/useDocument';

export function DocumentTasksPanel({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const [showClosed, setShowClosed] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState(false);
  const tasks = useQuery({
    queryKey: ['tasks', 'document', doc.id, showClosed],
    queryFn: () =>
      api.get<Page<Task>>(
        `/documents/${doc.id}/tasks${qs({ status: showClosed ? undefined : 'open', pageSize: 100 })}`,
      ),
  });

  return (
    <div className="panel stack">
      <div className="row">
        {can(doc, 'create_task') && (
          <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
            <PlusIcon size={14} /> {t('Novi zadatak', 'New task')}
          </Button>
        )}
        <label className="checkbox small">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(e) => setShowClosed(e.target.checked)}
          />
          {t('Prikaži završene', 'Show done')}
        </label>
      </div>
      <QueryView query={tasks}>
        {(page) =>
          page.items.length === 0 ? (
            <EmptyState title={t('Nema zadataka', 'No tasks')} />
          ) : (
            <TaskList tasks={page.items} onOpen={setEditing} showDocument={false} />
          )
        }
      </QueryView>
      <TaskModal
        open={creating}
        onClose={() => setCreating(false)}
        document={{ id: doc.id, members: doc.members }}
      />
      <TaskModal
        open={!!editing}
        onClose={() => setEditing(null)}
        task={editing}
        document={{ id: doc.id, members: doc.members }}
      />
    </div>
  );
}
