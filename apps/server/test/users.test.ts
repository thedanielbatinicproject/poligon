import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { auditLog, users } from '../src/db/schema.js';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();

describe('user directory and profiles', () => {
  it('lets any user find others by name, without emails for students', async () => {
    const { agent } = await createUser(t, 'student');
    await createUser(t, 'mentor', { firstName: 'Marko', lastName: 'Mentorić' });
    const res = await agent.get('/api/users/directory?q=mentor').expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ firstName: 'Marko', role: 'mentor' });
    expect(res.body.items[0].email).toBeUndefined();
  });

  it('shows emails to mentors and admins', async () => {
    const { agent } = await createUser(t, 'mentor');
    const { user } = await createUser(t, 'student');
    const res = await agent.get(`/api/users/${user.id}`).expect(200);
    expect(res.body.user.email).toBe(user.email);
  });

  it('a student can see basic info about an admin instead of an error (issue #5)', async () => {
    const { agent } = await createUser(t, 'student');
    const { user: admin } = await createUser(t, 'admin');
    const res = await agent.get(`/api/users/${admin.id}`).expect(200);
    expect(res.body.user).toMatchObject({ id: admin.id, role: 'admin' });
    expect(res.body.user.email).toBeUndefined();
  });

  it('students cannot search by email', async () => {
    const { agent } = await createUser(t, 'student');
    await createUser(t, 'mentor', { email: 'tajna.adresa@fer.hr' });
    const res = await agent.get('/api/users/directory?q=tajna').expect(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('treats LIKE wildcards in the search as text', async () => {
    const { agent } = await createUser(t, 'student');
    const res = await agent.get('/api/users/directory?q=%25').expect(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('lets a user edit their own name but not their role or email', async () => {
    const { agent, user } = await createUser(t, 'student');
    const res = await agent
      .patch('/api/users/me')
      .send({ firstName: 'Novo', role: 'admin', email: 'x@y.hr' })
      .expect(200);
    expect(res.body.user).toMatchObject({ firstName: 'Novo', role: 'student', email: user.email });
  });

  it('lists the user’s own sessions and can log out other devices', async () => {
    const { agent, user } = await createUser(t, 'student');
    const other = t.agent();
    await other.post('/api/auth/login').send({ email: user.email, password: 'test password 123' });
    const list = await agent.get('/api/users/me/sessions').expect(200);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    await agent.delete('/api/users/me/sessions').expect(204);
    await other.get('/api/auth/me').expect(401);
    await agent.get('/api/auth/me').expect(200);
  });

  it('requires login', async () => {
    await t.agent().get('/api/users/directory').expect(401);
    await t.agent().get('/api/users/me/preferences').expect(401);
  });
});

describe('remembered UI state', () => {
  it('starts empty and remembers the last page, document and cursor', async () => {
    const { agent } = await createUser(t, 'mentor');
    const empty = await agent.get('/api/users/me/preferences').expect(200);
    expect(empty.body.preferences).toEqual({
      lastRoute: null,
      lastDocumentId: null,
      documents: {},
    });

    const { id: typeId } = await createDocumentType(t);
    const created = await agent.post('/api/documents').send({ title: 'Rad', typeId }).expect(201);
    const id = created.body.document.id as number;
    const state = { anchor: 12, head: 15, scrollTop: 340, panel: 'files' };
    await agent
      .patch('/api/users/me/preferences')
      .send({
        lastRoute: `/documents/${id}`,
        lastDocumentId: id,
        document: { documentId: id, state },
      })
      .expect(204);

    const res = await agent.get('/api/users/me/preferences').expect(200);
    expect(res.body.preferences).toEqual({
      lastRoute: `/documents/${id}`,
      lastDocumentId: id,
      documents: { [id]: state },
    });

    // A later update keeps what it does not name.
    await agent.patch('/api/users/me/preferences').send({ lastRoute: '/tasks' }).expect(204);
    const after = await agent.get('/api/users/me/preferences').expect(200);
    expect(after.body.preferences).toMatchObject({ lastRoute: '/tasks', lastDocumentId: id });
    expect(after.body.preferences.documents[id]).toEqual(state);
  });

  it('refuses routes to other sites and forgets a missing document', async () => {
    const { agent } = await createUser(t, 'student');
    for (const lastRoute of ['//evil.example', 'https://evil.example', '/\\evil.example']) {
      await agent.patch('/api/users/me/preferences').send({ lastRoute }).expect(400);
    }
    await agent.patch('/api/users/me/preferences').send({ lastDocumentId: 999999 }).expect(204);
    const res = await agent.get('/api/users/me/preferences').expect(200);
    expect(res.body.preferences.lastDocumentId).toBeNull();
  });

  it('keeps positions for a limited number of documents', async () => {
    const { agent } = await createUser(t, 'student');
    const state = { anchor: 0, head: 0, scrollTop: 0 };
    for (let id = 1; id <= 55; id++) {
      await agent
        .patch('/api/users/me/preferences')
        .send({ document: { documentId: id, state } })
        .expect(204);
    }
    const res = await agent.get('/api/users/me/preferences').expect(200);
    const ids = Object.keys(res.body.preferences.documents);
    expect(ids).toHaveLength(50);
    expect(ids).toContain('55');
  });
});

describe('admin user management', () => {
  it('is admin-only', async () => {
    const { agent } = await createUser(t, 'mentor');
    await agent.get('/api/admin/users').expect(403);
  });

  it('lists and searches users with pagination', async () => {
    const { agent } = await createUser(t, 'admin');
    for (let i = 0; i < 3; i++) await createUser(t, 'student');
    const res = await agent.get('/api/admin/users?pageSize=2&role=student').expect(200);
    expect(res.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toHaveProperty('hasLocalPassword', true);
  });

  it('creates a user and emails an invitation link', async () => {
    const { agent } = await createUser(t, 'admin');
    const res = await agent
      .post('/api/admin/users')
      .send({ email: 'Nova@FER.hr', firstName: 'Nova', lastName: 'Studentica', role: 'student' })
      .expect(201);
    expect(res.body.user).toMatchObject({
      email: 'nova@fer.hr',
      role: 'student',
      hasLocalPassword: false,
    });
    expect(t.mailer.last()?.subject).toMatch(/Otvoren vam je račun/);
    const [entry] = await t.db.select().from(auditLog).where(eq(auditLog.action, 'user.create'));
    expect(entry?.entityId).toBe(res.body.user.id);
  });

  it('rejects a duplicate email with 409', async () => {
    const { agent, user } = await createUser(t, 'admin');
    await agent
      .post('/api/admin/users')
      .send({ email: user.email.toUpperCase(), firstName: 'A', lastName: 'B' })
      .expect(409);
  });

  it('changes role and disables a user, ending their sessions', async () => {
    const { agent } = await createUser(t, 'admin');
    const student = await createUser(t, 'student');
    await agent
      .patch(`/api/admin/users/${student.user.id}`)
      .send({ role: 'mentor', disabled: true })
      .expect(200);
    await student.agent.get('/api/auth/me').expect(401);
    const [row] = await t.db.select().from(users).where(eq(users.id, student.user.id));
    expect(row?.role).toBe('mentor');
    expect(row?.disabledAt).not.toBeNull();
  });

  it('an admin cannot demote or disable themselves', async () => {
    const { agent, user } = await createUser(t, 'admin');
    await createUser(t, 'admin');
    await agent.patch(`/api/admin/users/${user.id}`).send({ role: 'student' }).expect(400);
    await agent.patch(`/api/admin/users/${user.id}`).send({ disabled: true }).expect(400);
    await agent.delete(`/api/admin/users/${user.id}`).expect(400);
  });

  it('an admin cannot demote themselves through a bulk update', async () => {
    const a = await createUser(t, 'admin');
    const b = await createUser(t, 'admin');
    await a.agent.patch(`/api/admin/users/${b.user.id}`).send({ disabled: true }).expect(200);
    await a.agent
      .post('/api/admin/users/bulk-role')
      .send({ userIds: [a.user.id], role: 'mentor' })
      .expect(400);
  });

  it('bulk-updates roles', async () => {
    const { agent } = await createUser(t, 'admin');
    const s1 = await createUser(t, 'user');
    const s2 = await createUser(t, 'user');
    const res = await agent
      .post('/api/admin/users/bulk-role')
      .send({ userIds: [s1.user.id, s2.user.id], role: 'student' })
      .expect(200);
    expect(res.body.updated).toBe(2);
  });

  it('deletes a user without content, and refuses one who authored documents', async () => {
    const { agent, user: admin } = await createUser(t, 'admin');
    const plain = await createUser(t, 'student');
    await agent.delete(`/api/admin/users/${plain.user.id}`).expect(204);

    const mentor = await createUser(t, 'mentor');
    const type = await t.db.execute(
      `insert into document_types (name) values ('Seminar') returning id`,
    );
    const typeId = (type.rows[0] as { id: number }).id;
    await mentor.agent.post('/api/documents').send({ title: 'Rad', typeId }).expect(201);
    const res = await agent.delete(`/api/admin/users/${mentor.user.id}`).expect(409);
    expect(res.body.error.code).toBe('user_has_content');
    expect(admin.id).toBeGreaterThan(0);
  });

  it('lists and revokes a user’s sessions without exposing session ids', async () => {
    const { agent } = await createUser(t, 'admin');
    const student = await createUser(t, 'student');
    const list = await agent.get(`/api/admin/users/${student.user.id}/sessions`).expect(200);
    const handle = list.body.items[0].id as string;
    expect(handle).toMatch(/^[0-9a-f]{24}$/);
    await agent.delete(`/api/admin/users/${student.user.id}/sessions/${handle}`).expect(204);
    await student.agent.get('/api/auth/me').expect(401);
  });

  it('resends a password link', async () => {
    const { agent } = await createUser(t, 'admin');
    const student = await createUser(t, 'student');
    await agent.post(`/api/admin/users/${student.user.id}/password-link`).expect(202);
    expect(t.mailer.last()?.to).toBe(student.user.email);
  });
});
