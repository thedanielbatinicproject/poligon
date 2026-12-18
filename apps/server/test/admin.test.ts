import { describe, expect, it } from 'vitest';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();

describe('admin overview', () => {
  it('is for admins only', async () => {
    const mentor = await createUser(t, 'mentor');
    for (const path of ['stats', 'system', 'audit', 'sessions']) {
      await mentor.agent.get(`/api/admin/${path}`).expect(403);
      await t.agent().get(`/api/admin/${path}`).expect(401);
    }
  });

  it('counts users, documents, tasks and messages', async () => {
    const admin = await createUser(t, 'admin');
    const mentor = await createUser(t, 'mentor');
    const student = await createUser(t, 'student');
    const type = await createDocumentType(t);
    const doc = await mentor.agent.post('/api/documents').send({ title: 'A', typeId: type.id });
    await mentor.agent
      .post(`/api/documents/${doc.body.document.id}/tasks`)
      .send({ title: 'kasni', startsAt: '2020-01-01T00:00:00Z', dueAt: '2020-01-02T00:00:00Z' })
      .expect(201);
    await student.agent.post(`/api/messages/${mentor.user.id}`).send({ body: 'bok' }).expect(201);

    const stats = await admin.agent.get('/api/admin/stats').expect(200);
    expect(stats.body).toMatchObject({
      users: { total: 3, disabled: 0, byRole: { admin: 1, mentor: 1, student: 1, user: 0 } },
      documents: { total: 1, byStatus: { draft: 1 } },
      tasks: { open: 1, closed: 0, overdue: 1 },
      messagesLast7Days: 1,
      activeSessions: 3,
    });
  });

  it('reports system status', async () => {
    const admin = await createUser(t, 'admin');
    const res = await admin.agent.get('/api/admin/system').expect(200);
    expect(res.body.nodeVersion).toBe(process.version);
    expect(res.body.database.sizeBytes).toBeGreaterThan(0);
    expect(res.body.storage.diskTotalBytes).toBeGreaterThan(0);
  });

  it('filters the global audit log', async () => {
    const admin = await createUser(t, 'admin');
    const mentor = await createUser(t, 'mentor');
    const type = await createDocumentType(t);
    await mentor.agent.post('/api/documents').send({ title: 'A', typeId: type.id }).expect(201);
    const all = await admin.agent.get('/api/admin/audit').expect(200);
    expect(all.body.total).toBeGreaterThan(0);
    const docs = await admin.agent.get('/api/admin/audit?action=document.').expect(200);
    expect(docs.body.items.every((e: { action: string }) => e.action.startsWith('document.'))).toBe(
      true,
    );
    expect(all.body.actions).toContain('document.create');
    const search = await admin.agent
      .get(`/api/admin/audit?q=${encodeURIComponent(mentor.user.lastName)}`)
      .expect(200);
    expect(search.body.total).toBeGreaterThan(0);
    const missing = await admin.agent.get('/api/admin/audit?q=nema-takvog-zapisa').expect(200);
    expect(missing.body.total).toBe(0);
    const oldest = await admin.agent.get('/api/admin/audit?sort=oldest&pageSize=1').expect(200);
    const newest = await admin.agent.get('/api/admin/audit?pageSize=1').expect(200);
    expect(oldest.body.items[0].id).toBeLessThanOrEqual(newest.body.items[0].id);
    await admin.agent.get('/api/admin/audit?from=yesterday').expect(400);
    const byUser = await admin.agent.get(`/api/admin/audit?userId=${mentor.user.id}`).expect(200);
    expect(
      byUser.body.items.every((e: { user: { id: number } }) => e.user.id === mentor.user.id),
    ).toBe(true);
  });

  it('lists every session and revokes one', async () => {
    const admin = await createUser(t, 'admin');
    const student = await createUser(t, 'student');
    const list = await admin.agent.get('/api/admin/sessions').expect(200);
    expect(list.body.items).toHaveLength(2);
    const mine = list.body.items.find((s: { current: boolean }) => s.current);
    expect(mine.user.id).toBe(admin.user.id);
    const theirs = list.body.items.find(
      (s: { user: { id: number } }) => s.user.id === student.user.id,
    );
    await admin.agent.delete(`/api/admin/sessions/${theirs.id}`).expect(204);
    await student.agent.get('/api/auth/me').expect(401);
    await admin.agent.delete(`/api/admin/sessions/${theirs.id}`).expect(404);
    await admin.agent.delete('/api/admin/sessions/not-a-handle').expect(404);
  });
});
