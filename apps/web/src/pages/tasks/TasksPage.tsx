import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Page, Task } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { useStoredState } from '../../lib/preferences';
import { isOverdue, TaskList } from '../../components/tasks/TaskList';
import { TaskModal } from '../../components/tasks/TaskModal';
import { Button } from '../../ui/Button';
import { PlusIcon } from '../../ui/icons';
import { EmptyState, QueryView } from '../../ui/states';
import { Tabs } from '../../ui/Tabs';

type View = 'list' | 'calendar';
type Scope = 'all' | 'assigned' | 'created';

export default function TasksPage() {
  const { t } = useI18n();
  // Remembered in this browser, like the rest of where the user left off.
  const [view, setView] = useStoredState<View>('tasks.view', 'list', ['list', 'calendar']);
  const [scope, setScope] = useStoredState<Scope>('tasks.scope', 'all', [
    'all',
    'assigned',
    'created',
  ]);
  const [showClosed, setShowClosed] = useStoredState<boolean>('tasks.showClosed', false);
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState<Date | null>(null);

  // The calendar grid shows whole weeks around the month.
  const range = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - ((start.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(start.getDate() + 42);
    return { start, end };
  }, [month]);

  const tasks = useQuery({
    queryKey: [
      'tasks',
      'mine',
      view,
      scope,
      showClosed,
      view === 'calendar' ? range.start.toISOString() : null,
    ],
    queryFn: () =>
      api.get<Page<Task>>(
        `/tasks${qs({
          scope,
          status: view === 'list' && !showClosed ? 'open' : undefined,
          from: view === 'calendar' ? range.start.toISOString() : undefined,
          to: view === 'calendar' ? range.end.toISOString() : undefined,
          pageSize: 500,
        })}`,
      ),
    placeholderData: keepPreviousData,
  });

  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Zadaci', 'Tasks')}</h1>
        <Button variant="primary" onClick={() => setCreating(new Date())}>
          <PlusIcon size={16} /> {t('Novi osobni zadatak', 'New personal task')}
        </Button>
      </div>
      <div className="filters card">
        <Tabs
          label={t('Prikaz', 'View')}
          tabs={[
            { key: 'list', label: t('Popis', 'List') },
            { key: 'calendar', label: t('Kalendar', 'Calendar') },
          ]}
          active={view}
          onChange={setView}
        />
        <select
          className="select select--inline"
          aria-label={t('Koji zadaci', 'Which tasks')}
          value={scope}
          onChange={(e) => setScope(e.target.value as Scope)}
        >
          <option value="all">{t('Svi moji', 'All mine')}</option>
          <option value="assigned">{t('Dodijeljeni meni', 'Assigned to me')}</option>
          <option value="created">{t('Koje sam zadao', 'Created by me')}</option>
        </select>
        {view === 'list' && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={showClosed}
              onChange={(e) => setShowClosed(e.target.checked)}
            />
            {t('Prikaži završene', 'Show done')}
          </label>
        )}
      </div>
      <QueryView query={tasks}>
        {(page) =>
          view === 'list' ? (
            page.items.length === 0 ? (
              <EmptyState title={t('Nema zadataka', 'No tasks')} />
            ) : (
              <div className="card">
                <TaskList tasks={sortTasks(page.items)} onOpen={setEditing} />
              </div>
            )
          ) : (
            <Calendar
              month={month}
              start={range.start}
              tasks={page.items}
              onMonth={setMonth}
              onOpen={setEditing}
              onDay={(d) => setCreating(d)}
            />
          )
        }
      </QueryView>
      <TaskModal
        open={!!creating}
        onClose={() => setCreating(null)}
        defaultStart={creating ?? undefined}
      />
      <TaskModal open={!!editing} onClose={() => setEditing(null)} task={editing} />
    </main>
  );
}

function sortTasks(tasks: Task[]): Task[] {
  const key = (t: Task) => new Date(t.dueAt ?? t.startsAt).getTime();
  return [...tasks].sort(
    (a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || key(a) - key(b),
  );
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

function Calendar({
  month,
  start,
  tasks,
  onMonth,
  onOpen,
  onDay,
}: {
  month: Date;
  start: Date;
  tasks: Task[];
  onMonth: (d: Date) => void;
  onOpen: (t: Task) => void;
  onDay: (d: Date) => void;
}) {
  const { t, lang } = useI18n();
  const locale = lang === 'hr' ? 'hr-HR' : 'en-GB';
  const today = new Date();
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const weekdays = days.slice(0, 7).map((d) => d.toLocaleDateString(locale, { weekday: 'short' }));

  // A task shows on every day from its start to its due date.
  const onDayTasks = (day: Date) => {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
    const dayEnd = dayStart + 86_400_000;
    return tasks.filter((task) => {
      const s = new Date(task.startsAt).getTime();
      const e = new Date(task.dueAt ?? task.startsAt).getTime();
      return s < dayEnd && e >= dayStart;
    });
  };

  const shift = (n: number) => onMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));

  return (
    <section className="card calendar">
      <div className="calendar__head">
        <Button
          size="sm"
          onClick={() => shift(-1)}
          aria-label={t('Prethodni mjesec', 'Previous month')}
        >
          ‹
        </Button>
        <h2>{month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</h2>
        <Button size="sm" onClick={() => shift(1)} aria-label={t('Sljedeći mjesec', 'Next month')}>
          ›
        </Button>
        <Button
          size="sm"
          variant="link"
          onClick={() => onMonth(new Date(today.getFullYear(), today.getMonth(), 1))}
        >
          {t('Danas', 'Today')}
        </Button>
      </div>
      <div className="calendar__grid" role="grid">
        {weekdays.map((w) => (
          <div key={w} className="calendar__weekday" role="columnheader">
            {w}
          </div>
        ))}
        {days.map((day) => {
          const list = onDayTasks(day);
          return (
            <div
              key={day.toISOString()}
              role="gridcell"
              className={`calendar__day${day.getMonth() !== month.getMonth() ? ' is-other' : ''}${sameDay(day, today) ? ' is-today' : ''}`}
            >
              <button
                className="calendar__date"
                onClick={() => onDay(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9))}
                aria-label={t(
                  `Novi zadatak ${day.toLocaleDateString(locale)}`,
                  `New task on ${day.toLocaleDateString(locale)}`,
                )}
              >
                {day.getDate()}
              </button>
              {list.slice(0, 3).map((task) => (
                <button
                  key={task.id}
                  className={`calendar__task${task.status === 'closed' ? ' is-done' : ''}${isOverdue(task) ? ' is-overdue' : ''}`}
                  onClick={() => onOpen(task)}
                  title={task.title}
                >
                  {task.title}
                </button>
              ))}
              {list.length > 3 && <span className="muted small">+{list.length - 3}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
