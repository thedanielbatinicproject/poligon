import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { documentStatusHistory } from '../src/db/schema.js';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();
let typeId: number;

beforeEach(async () => {
  typeId = (await createDocumentType(t)).id;
});

/** A mentor-owned document with a student editor, a viewer, a co-mentor and an outsider. */
async function scenario() {
  const owner = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const coMentor = await createUser(t, 'mentor');
  const outsider = await createUser(t, 'mentor');
  const admin = await createUser(t, 'admin');

  const created = await owner.agent
    .post('/api/documents')
    .send({ title: 'Diplomski rad', typeId, abstract: 'Sažetak' })
    .expect(201);
  const id = created.body.document.id as number;
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' })
    .expect(201);
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' })
    .expect(201);
  await admin.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: coMentor.user.id, role: 'mentor' })
    .expect(201);
  return { id, owner, student, viewer, coMentor, outsider, admin };
}

describe('creating documents', () => {
  it('mentors create documents and become owner; history starts at draft', async () => {
    const mentor = await createUser(t, 'mentor');
    const res = await mentor.agent
      .post('/api/documents')
      .send({ title: 'Rad', typeId })
      .expect(201);
    expect(res.body.document).toMatchObject({ title: 'Rad', status: 'draft', myRole: 'owner' });
    expect(res.body.document.permissions).toContain('manage_members');
    const history = await t.db
      .select()
      .from(documentStatusHistory)
      .where(eq(documentStatusHistory.documentId, res.body.document.id));
    expect(history.map((h) => h.status)).toEqual(['draft']);
  });

  it('students cannot create documents', async () => {
    const student = await createUser(t, 'student');
    await student.agent.post('/api/documents').send({ title: 'Rad', typeId }).expect(403);
  });

  it('rejects an unknown document type', async () => {
    const mentor = await createUser(t, 'mentor');
    await mentor.agent.post('/api/documents').send({ title: 'Rad', typeId: 9999 }).expect(400);
  });
});

describe('visibility', () => {
  it('lists only documents the user is a member of', async () => {
    const s = await scenario();
    const mine = await s.student.agent.get('/api/documents').expect(200);
    expect(mine.body.items.map((d: { id: number }) => d.id)).toEqual([s.id]);
    expect(mine.body.items[0]).toMatchObject({ myRole: 'editor' });
    expect(mine.body.items[0].owners[0].id).toBe(s.owner.user.id);
    expect(mine.body.items[0]).not.toHaveProperty('latexContent');

    const other = await s.outsider.agent.get('/api/documents').expect(200);
    expect(other.body.items).toEqual([]);
  });

  it('a non-member gets 404, not 403, so ids cannot be probed', async () => {
    const s = await scenario();
    await s.outsider.agent.get(`/api/documents/${s.id}`).expect(404);
    await s.outsider.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'x' })
      .expect(404);
  });

  it('admins can list every document with scope=all', async () => {
    const s = await scenario();
    const res = await s.admin.agent.get('/api/documents?scope=all').expect(200);
    expect(res.body.total).toBe(1);
    // scope=all is ignored for non-admins
    const res2 = await s.outsider.agent.get('/api/documents?scope=all').expect(200);
    expect(res2.body.total).toBe(0);
  });

  it('filters by status and searches titles', async () => {
    const s = await scenario();
    expect((await s.owner.agent.get('/api/documents?q=diplom').expect(200)).body.total).toBe(1);
    expect((await s.owner.agent.get('/api/documents?status=graded').expect(200)).body.total).toBe(
      0,
    );
  });
});

describe('mentor list', () => {
  it('counts statuses before the status filter, sorts, finds #id and lists editors', async () => {
    const s = await scenario();
    const second = await s.owner.agent
      .post('/api/documents')
      .send({ title: 'Aaa seminar', typeId })
      .expect(201);
    const secondId = second.body.document.id as number;
    await s.owner.agent
      .put(`/api/documents/${secondId}/status`)
      .send({ status: 'under_review' })
      .expect(200);

    const filtered = await s.owner.agent.get('/api/documents?status=draft').expect(200);
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.statusCounts).toMatchObject({ draft: 1, under_review: 1, graded: 0 });

    const byTitle = await s.owner.agent.get('/api/documents?sort=title').expect(200);
    expect(byTitle.body.items.map((d: { id: number }) => d.id)).toEqual([secondId, s.id]);

    const byId = await s.owner.agent.get(`/api/documents?q=%23${s.id}`).expect(200);
    expect(byId.body.items.map((d: { id: number }) => d.id)).toEqual([s.id]);
    expect(byId.body.items[0].editors.map((u: { id: number }) => u.id)).toEqual([
      s.student.user.id,
    ]);

    await s.owner.agent.get('/api/documents?sort=nonsense').expect(400);
  });
});

describe('editing', () => {
  it('editors edit content and abstract but not the title', async () => {
    const s = await scenario();
    await s.student.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: '\\section{Uvod}' })
      .expect(204);
    await s.student.agent
      .patch(`/api/documents/${s.id}`)
      .send({ abstract: 'Novi sažetak' })
      .expect(200);
    await s.student.agent
      .patch(`/api/documents/${s.id}`)
      .send({ title: 'Drugi naslov' })
      .expect(403);
    const doc = await s.owner.agent.get(`/api/documents/${s.id}`).expect(200);
    expect(doc.body.document).toMatchObject({
      latexContent: '\\section{Uvod}',
      abstract: 'Novi sažetak',
    });
  });

  it('viewers cannot edit', async () => {
    const s = await scenario();
    await s.viewer.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'x' })
      .expect(403);
  });

  it('a mentor who is not on the document cannot edit it (v2 allowed it)', async () => {
    const s = await scenario();
    await s.outsider.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'x' })
      .expect(404);
  });
});

describe('workflow', () => {
  it('a student submits and withdraws, but cannot set other statuses', async () => {
    const s = await scenario();
    await s.student.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'submitted' })
      .expect(200);
    await s.student.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'draft' })
      .expect(200);
    await s.student.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'finished' })
      .expect(403);
  });

  it('mentors set any status; history records who changed it', async () => {
    const s = await scenario();
    await s.coMentor.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'under_review' })
      .expect(200);
    const history = await s.student.agent
      .get(`/api/documents/${s.id}/status-history?sort=oldest`)
      .expect(200);
    expect(history.body.items.map((h: { status: string }) => h.status)).toEqual([
      'draft',
      'under_review',
    ]);
    expect(history.body.items[1].changedBy.id).toBe(s.coMentor.user.id);
  });

  it('a finished document is read-only for the student', async () => {
    const s = await scenario();
    await s.owner.agent
      .put(`/api/documents/${s.id}/status`)
      .send({ status: 'finished' })
      .expect(200);
    await s.student.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'x' })
      .expect(403);
    const doc = await s.student.agent.get(`/api/documents/${s.id}`).expect(200);
    expect(doc.body.document.permissions).toEqual(['view', 'render', 'create_task', 'comment']);
  });

  it('only mentors on the document grade it, within 1–100', async () => {
    const s = await scenario();
    await s.student.agent.put(`/api/documents/${s.id}/grade`).send({ grade: 100 }).expect(403);
    await s.coMentor.agent.put(`/api/documents/${s.id}/grade`).send({ grade: 101 }).expect(400);
    const res = await s.coMentor.agent
      .put(`/api/documents/${s.id}/grade`)
      .send({ grade: 92 })
      .expect(200);
    expect(res.body.document.grade).toBe(92);
  });
});

describe('members', () => {
  it('owners add editors and viewers but not mentors', async () => {
    const s = await scenario();
    const extra = await createUser(t, 'mentor');
    await s.owner.agent
      .post(`/api/documents/${s.id}/members`)
      .send({ userId: extra.user.id, role: 'mentor' })
      .expect(403);
  });

  it('students cannot be made mentors or owners, even by an admin', async () => {
    const s = await scenario();
    const res = await s.admin.agent
      .put(`/api/documents/${s.id}/members/${s.student.user.id}`)
      .send({ role: 'mentor' })
      .expect(400);
    expect(res.body.error.code).toBe('role_not_allowed');
  });

  it('editors cannot manage members', async () => {
    const s = await scenario();
    await s.student.agent.delete(`/api/documents/${s.id}/members/${s.viewer.user.id}`).expect(403);
  });

  it('any member can leave, but the last owner cannot', async () => {
    const s = await scenario();
    await s.viewer.agent.delete(`/api/documents/${s.id}/members/${s.viewer.user.id}`).expect(204);
    const res = await s.owner.agent
      .delete(`/api/documents/${s.id}/members/${s.owner.user.id}`)
      .expect(409);
    expect(res.body.error.code).toBe('last_owner');
  });

  it('refuses duplicate members', async () => {
    const s = await scenario();
    await s.owner.agent
      .post(`/api/documents/${s.id}/members`)
      .send({ userId: s.student.user.id, role: 'viewer' })
      .expect(409);
  });
});

describe('history and audit queries', () => {
  it('status history pages, filters by status and user, newest first', async () => {
    const s = await scenario();
    for (const status of ['under_review', 'draft', 'under_review'] as const) {
      await s.coMentor.agent.put(`/api/documents/${s.id}/status`).send({ status }).expect(200);
    }
    const page = await s.student.agent
      .get(`/api/documents/${s.id}/status-history?pageSize=2`)
      .expect(200);
    expect(page.body.total).toBe(4);
    expect(page.body.items.map((h: { status: string }) => h.status)).toEqual([
      'under_review',
      'draft',
    ]);
    const reviews = await s.student.agent
      .get(`/api/documents/${s.id}/status-history?status=under_review`)
      .expect(200);
    expect(reviews.body.total).toBe(2);
    const byOwner = await s.student.agent
      .get(`/api/documents/${s.id}/status-history?userId=${s.owner.user.id}`)
      .expect(200);
    expect(byOwner.body.items.map((h: { status: string }) => h.status)).toEqual(['draft']);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const none = await s.student.agent
      .get(`/api/documents/${s.id}/status-history?from=${encodeURIComponent(future)}`)
      .expect(200);
    expect(none.body.total).toBe(0);
  });

  it("the document's audit log includes its tasks, searches and pages", async () => {
    const s = await scenario();
    await s.owner.agent
      .post(`/api/documents/${s.id}/tasks`)
      .send({ title: 'Poglavlje 2' })
      .expect(201);
    const all = await s.coMentor.agent.get(`/api/documents/${s.id}/audit-log`).expect(200);
    const actions = all.body.items.map((e: { action: string }) => e.action);
    expect(actions).toContain('task.create');
    expect(actions).toContain('document.member_add');
    expect(all.body.actions).toEqual(expect.arrayContaining(['task.create', 'document.create']));

    const tasksOnly = await s.coMentor.agent
      .get(`/api/documents/${s.id}/audit-log?action=task.`)
      .expect(200);
    expect(
      tasksOnly.body.items.every((e: { action: string }) => e.action.startsWith('task.')),
    ).toBe(true);
    const search = await s.coMentor.agent
      .get(`/api/documents/${s.id}/audit-log?q=${encodeURIComponent('poglavlje')}`)
      .expect(200);
    expect(search.body.items.map((e: { action: string }) => e.action)).toEqual(['task.create']);

    const first = await s.coMentor.agent
      .get(`/api/documents/${s.id}/audit-log?pageSize=1&sort=oldest`)
      .expect(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.items[0].action).toBe('document.create');
    expect(first.body.total).toBe(all.body.total);
  });

  it('another document never shows up in the log', async () => {
    const a = await scenario();
    const b = await scenario();
    const log = await a.admin.agent
      .get(`/api/documents/${a.id}/audit-log?pageSize=200`)
      .expect(200);
    expect(
      log.body.items.every(
        (e: { entityType: string; entityId: number; metadata: { documentId?: number } | null }) =>
          (e.entityType === 'document' && e.entityId === a.id) || e.metadata?.documentId === a.id,
      ),
    ).toBe(true);
    expect(b.id).not.toBe(a.id);
  });
});

describe('deleting and auditing', () => {
  it('only owners and admins delete; the deletion is audited', async () => {
    const s = await scenario();
    await s.coMentor.agent.delete(`/api/documents/${s.id}`).expect(403);
    const audit = await s.coMentor.agent.get(`/api/documents/${s.id}/audit-log`).expect(200);
    expect(audit.body.items.map((e: { action: string }) => e.action)).toContain('document.create');
    await s.student.agent.get(`/api/documents/${s.id}/audit-log`).expect(403);

    await s.owner.agent.delete(`/api/documents/${s.id}`).expect(204);
    await s.owner.agent.get(`/api/documents/${s.id}`).expect(404);
  });
});

describe('document types', () => {
  it('everyone lists types; only admins change them; a used type cannot be deleted', async () => {
    const s = await scenario();
    expect((await s.student.agent.get('/api/document-types').expect(200)).body.items).toHaveLength(
      1,
    );
    await s.owner.agent.post('/api/document-types').send({ name: 'Seminar' }).expect(403);
    const created = await s.admin.agent
      .post('/api/document-types')
      .send({ name: 'Seminar' })
      .expect(201);
    await s.admin.agent.post('/api/document-types').send({ name: 'Seminar' }).expect(409);
    await s.admin.agent.delete(`/api/document-types/${created.body.type.id}`).expect(204);
    await s.admin.agent.delete(`/api/document-types/${typeId}`).expect(409);
  });
});

describe('input validation', () => {
  it('rejects malformed ids', async () => {
    const mentor = await createUser(t, 'mentor');
    await mentor.agent.get('/api/documents/abc').expect(400);
    await mentor.agent.get('/api/documents/99999999999').expect(400);
  });
});
