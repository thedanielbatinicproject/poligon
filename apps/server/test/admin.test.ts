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

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('admin lists across documents', () => {
  async function world() {
    const admin = await createUser(t, 'admin');
    const mentor = await createUser(t, 'mentor');
    const student = await createUser(t, 'student');
    const type = await createDocumentType(t);
    const a = (
      await mentor.agent
        .post('/api/documents')
        .send({ title: 'Diplomski o grafovima', typeId: type.id })
        .expect(201)
    ).body.document.id as number;
    const b = (
      await mentor.agent
        .post('/api/documents')
        .send({ title: 'Seminar', typeId: type.id, language: 'en' })
        .expect(201)
    ).body.document.id as number;
    await mentor.agent
      .post(`/api/documents/${a}/members`)
      .send({ userId: student.user.id, role: 'editor' })
      .expect(201);
    await student.agent
      .post(`/api/documents/${a}/files`)
      .attach('file', PNG, 'graf.png')
      .expect(201);
    await mentor.agent.post(`/api/documents/${b}/files`).attach('file', PNG, 'logo.png');
    await mentor.agent
      .post(`/api/documents/${a}/versions`)
      .send({ label: 'Predano', includePdf: false })
      .expect(201);
    await mentor.agent.post(`/api/documents/${b}/share`).expect(200);
    return { admin, mentor, student, a, b };
  }

  it('is for admins only', async () => {
    const mentor = await createUser(t, 'mentor');
    for (const path of ['documents', 'files', 'versions', 'activity']) {
      await mentor.agent.get(`/api/admin/${path}`).expect(403);
    }
  });

  it('lists every document with people, counts and filters', async () => {
    const w = await world();
    const all = await w.admin.agent.get('/api/admin/documents').expect(200);
    expect(all.body.total).toBe(2);
    const docA = all.body.items.find((d: { id: number }) => d.id === w.a);
    expect(docA).toMatchObject({
      fileCount: 1,
      versionCount: 1,
      memberCount: 2,
      shared: false,
      render: null,
    });
    expect(docA.fileBytes).toBe(PNG.length);
    expect(docA.owners[0].id).toBe(w.mentor.user.id);
    expect(docA.editors[0].id).toBe(w.student.user.id);
    expect(all.body.statusCounts.draft).toBe(2);

    const q = async (s: string) =>
      (await w.admin.agent.get(`/api/admin/documents?${s}`).expect(200)).body.items.map(
        (d: { id: number }) => d.id,
      );
    expect(await q('q=grafov')).toEqual([w.a]);
    expect(await q(`q=%23${w.b}`)).toEqual([w.b]);
    expect(await q(`q=${encodeURIComponent(w.student.user.lastName)}`)).toEqual([w.a]);
    expect(await q(`userId=${w.student.user.id}`)).toEqual([w.a]);
    expect(await q('shared=true')).toEqual([w.b]);
    expect(await q('language=en')).toEqual([w.b]);
    expect(await q('sort=title&order=asc')).toEqual([w.a, w.b]);
    expect(await q('status=graded')).toEqual([]);
    await w.admin.agent.get('/api/admin/documents?sort=nope').expect(400);
  });

  it('lists files with totals per kind and versions across documents', async () => {
    const w = await world();
    const files = await w.admin.agent.get('/api/admin/files').expect(200);
    expect(files.body.total).toBe(2);
    expect(files.body.totalBytes).toBe(2 * PNG.length);
    expect(files.body.kinds.image).toEqual({ count: 2, bytes: 2 * PNG.length });
    const graf = await w.admin.agent.get('/api/admin/files?q=graf').expect(200);
    expect(graf.body.items).toHaveLength(1);
    expect(graf.body.items[0]).toMatchObject({
      originalName: 'graf.png',
      document: { id: w.a, title: 'Diplomski o grafovima' },
    });
    expect(graf.body.items[0].uploadedBy.id).toBe(w.student.user.id);
    const byKind = await w.admin.agent.get('/api/admin/files?kind=pdf').expect(200);
    expect(byKind.body.total).toBe(0);
    expect(byKind.body.kinds.image.count).toBe(2);

    const versions = await w.admin.agent.get('/api/admin/versions').expect(200);
    expect(versions.body.total).toBe(1);
    expect(versions.body.items[0]).toMatchObject({
      label: 'Predano',
      versionNumber: 1,
      hasPdf: false,
      document: { id: w.a },
    });
    expect((await w.admin.agent.get('/api/admin/versions?q=seminar').expect(200)).body.total).toBe(
      0,
    );
  });

  it('reports daily activity', async () => {
    const w = await world();
    const res = await w.admin.agent.get('/api/admin/activity?days=7').expect(200);
    expect(res.body.days).toHaveLength(7);
    const today = res.body.days[6];
    expect(today.day).toBe(new Date().toISOString().slice(0, 10));
    expect(today).toMatchObject({ newUsers: 3, newDocuments: 2, versions: 1, uploads: 2 });
    expect(res.body.largestDocuments).toHaveLength(2);
  });

  it('filters and sorts users by sign-in, activity and documents', async () => {
    const w = await world();
    const list = async (s: string) =>
      (await w.admin.agent.get(`/api/admin/users?${s}`).expect(200)).body;
    const byDocs = await list('sort=documents');
    expect(byDocs.items[0]).toMatchObject({ id: w.mentor.user.id, documentCount: 2 });
    expect(byDocs.items[0].activeSessions).toBeGreaterThan(0);
    expect((await list('login=password')).total).toBe(3);
    expect((await list('login=google')).total).toBe(0);
    expect((await list('activity=never')).total).toBe(
      byDocs.items.filter((u: { lastLoginAt: string | null }) => !u.lastLoginAt).length,
    );
    await w.admin.agent.get('/api/admin/users?sort=bad').expect(400);
  });
});
