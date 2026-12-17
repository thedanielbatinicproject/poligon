import { describe, expect, it } from 'vitest';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();

async function setup() {
  const type = await createDocumentType(t);
  const mentor = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const outsider = await createUser(t, 'student');
  const doc = await mentor.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id })
    .expect(201);
  const id = doc.body.document.id as number;
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' });
  return { id, mentor, student, viewer, outsider };
}

describe('document tasks', () => {
  it('a mentor assigns a task to a student, who sees it and closes it', async () => {
    const s = await setup();
    const created = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({
        title: 'Napiši uvod',
        assignedTo: s.student.user.id,
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .expect(201);
    const task = created.body.task;
    expect(task).toMatchObject({
      title: 'Napiši uvod',
      status: 'open',
      document: { id: s.id, title: 'Rad' },
      assignedTo: { id: s.student.user.id },
      permissions: { edit: true, setStatus: true, delete: true },
    });

    const mine = await s.student.agent.get('/api/tasks?scope=assigned').expect(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0].permissions).toEqual({ edit: false, setStatus: true, delete: false });

    // The assignee may only open and close it.
    await s.student.agent.patch(`/api/tasks/${task.id}`).send({ title: 'Drugo' }).expect(403);
    const closed = await s.student.agent
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'closed' })
      .expect(200);
    expect(closed.body.task.status).toBe('closed');
    expect(closed.body.task.closedAt).not.toBeNull();
    const reopened = await s.student.agent
      .patch(`/api/tasks/${task.id}`)
      .send({ status: 'open' })
      .expect(200);
    expect(reopened.body.task.closedAt).toBeNull();
    await s.student.agent.delete(`/api/tasks/${task.id}`).expect(403);
    await s.mentor.agent.delete(`/api/tasks/${task.id}`).expect(204);
  });

  it('every member sees the document tasks; outsiders get 404', async () => {
    const s = await setup();
    const created = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'Popravi literaturu' })
      .expect(201);
    const list = await s.viewer.agent.get(`/api/documents/${s.id}/tasks`).expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ title: 'Popravi literaturu' }] });
    await s.outsider.agent.get(`/api/documents/${s.id}/tasks`).expect(404);
    await s.outsider.agent.get(`/api/tasks/${created.body.task.id}`).expect(404);
    await s.outsider.agent
      .patch(`/api/tasks/${created.body.task.id}`)
      .send({ status: 'closed' })
      .expect(404);
  });

  it('editors add and manage their own tasks; viewers add none', async () => {
    const s = await setup();
    const own = await s.student.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'Moj podsjetnik' })
      .expect(201);
    await s.student.agent
      .patch(`/api/tasks/${own.body.task.id}`)
      .send({ title: 'Promijenjen' })
      .expect(200);
    const mentorTask = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'Mentorov' })
      .expect(201);
    await s.student.agent.delete(`/api/tasks/${mentorTask.body.task.id}`).expect(403);
    // Mentors manage everyone's tasks on their document.
    await s.mentor.agent
      .patch(`/api/tasks/${own.body.task.id}`)
      .send({ title: 'Mentor uredio' })
      .expect(200);
    await s.viewer.agent.post(`/api/documents/${s.id}/tasks`).send({ title: 'x' }).expect(403);
  });

  it('only document members can be assigned', async () => {
    const s = await setup();
    const res = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'x', assignedTo: s.outsider.user.id })
      .expect(400);
    expect(res.body.error.code).toBe('invalid_assignee');
  });

  it('a removed member loses their assignments on that document', async () => {
    const s = await setup();
    const created = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'x', assignedTo: s.student.user.id })
      .expect(201);
    await s.mentor.agent.delete(`/api/documents/${s.id}/members/${s.student.user.id}`).expect(204);
    const task = await s.mentor.agent.get(`/api/tasks/${created.body.task.id}`).expect(200);
    expect(task.body.task.assignedTo).toBeNull();
    const mine = await s.student.agent.get('/api/tasks').expect(200);
    expect(mine.body.items).toHaveLength(0);
  });

  it('rejects a due date before the start', async () => {
    const s = await setup();
    const res = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'x', startsAt: '2027-01-10T10:00:00Z', dueAt: '2027-01-01T10:00:00Z' })
      .expect(400);
    expect(res.body.error.code).toBe('due_before_start');
    const ok = await s.mentor.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'x', startsAt: '2027-01-01T10:00:00Z', dueAt: '2027-01-10T10:00:00Z' })
      .expect(201);
    await s.mentor.agent
      .patch(`/api/tasks/${ok.body.task.id}`)
      .send({ dueAt: '2026-12-01T10:00:00Z' })
      .expect(400);
  });

  it('deleting the document deletes its tasks', async () => {
    const s = await setup();
    await s.mentor.agent.post(`/api/documents/${s.id}/tasks`).send({ title: 'x' }).expect(201);
    await s.mentor.agent.delete(`/api/documents/${s.id}`).expect(204);
    const mine = await s.mentor.agent.get('/api/tasks').expect(200);
    expect(mine.body.total).toBe(0);
  });
});

describe('personal tasks', () => {
  it('are private to their creator and assignee', async () => {
    const student = await createUser(t, 'student');
    const other = await createUser(t, 'student');
    const created = await student.agent.post('/api/tasks').send({ title: 'Kupi kavu' }).expect(201);
    expect(created.body.task.document).toBeNull();
    await other.agent.get(`/api/tasks/${created.body.task.id}`).expect(404);
    const admin = await createUser(t, 'admin');
    await admin.agent.get(`/api/tasks/${created.body.task.id}`).expect(404);
  });

  it('only mentors and admins hand personal tasks to others', async () => {
    const student = await createUser(t, 'student');
    const other = await createUser(t, 'student');
    const mentor = await createUser(t, 'mentor');
    await student.agent
      .post('/api/tasks')
      .send({ title: 'x', assignedTo: other.user.id })
      .expect(400);
    await student.agent
      .post('/api/tasks')
      .send({ title: 'x', assignedTo: student.user.id })
      .expect(201);
    const given = await mentor.agent
      .post('/api/tasks')
      .send({ title: 'Prijava teme', assignedTo: student.user.id })
      .expect(201);
    const seen = await student.agent.get(`/api/tasks/${given.body.task.id}`).expect(200);
    expect(seen.body.task.permissions).toEqual({ edit: false, setStatus: true, delete: false });
  });
});

describe('listing', () => {
  it('filters by scope, status and date range (calendar)', async () => {
    const s = await setup();
    const make = (title: string, startsAt: string, dueAt: string | null, assignedTo?: number) =>
      s.mentor.agent
        .post(`/api/documents/${s.id}/tasks`)
        .send({ title, startsAt, dueAt, assignedTo: assignedTo ?? null })
        .expect(201);
    await make('siječanj', '2027-01-05T08:00:00Z', '2027-01-20T08:00:00Z', s.student.user.id);
    await make('veljača', '2027-02-05T08:00:00Z', null);
    const spans = await make('preko granice', '2027-01-25T08:00:00Z', '2027-02-10T08:00:00Z');
    await s.mentor.agent
      .patch(`/api/tasks/${spans.body.task.id}`)
      .send({ status: 'closed' })
      .expect(200);

    const titles = (res: { body: { items: { title: string }[] } }) =>
      res.body.items.map((i) => i.title).sort();
    const feb = await s.mentor.agent
      .get('/api/tasks')
      .query({ from: '2027-02-01T00:00:00Z', to: '2027-02-28T23:59:59Z' })
      .expect(200);
    expect(titles(feb)).toEqual(['preko granice', 'veljača']);
    const open = await s.mentor.agent.get('/api/tasks?status=open').expect(200);
    expect(titles(open)).toEqual(['siječanj', 'veljača']);
    const assigned = await s.student.agent.get('/api/tasks?scope=assigned').expect(200);
    expect(titles(assigned)).toEqual(['siječanj']);
    const created = await s.student.agent.get('/api/tasks?scope=created').expect(200);
    expect(created.body.total).toBe(0);
  });

  it('rejects malformed filters', async () => {
    const user = await createUser(t, 'student');
    await user.agent.get('/api/tasks?from=yesterday').expect(400);
    await user.agent.get('/api/tasks?scope=everyone').expect(400);
  });
});
