import { describe, expect, it } from 'vitest';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();
const ANCHOR = 'AQLqBgQ='; // any well-formed base64; positions are resolved only on accept

async function setup() {
  const type = await createDocumentType(t);
  const owner = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const outsider = await createUser(t, 'student');
  const doc = await owner.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id, latexContent: 'Tekst.' })
    .expect(201);
  const id = doc.body.document.id as number;
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' });
  return { id, owner, student, viewer, outsider, base: `/api/documents/${id}/comments` };
}

const comment = (body: string, extra: Record<string, unknown> = {}) => ({
  body,
  anchorStart: ANCHOR,
  anchorEnd: ANCHOR,
  quote: 'Tekst',
  ...extra,
});

describe('comments', () => {
  it('members comment and reply; everyone on the document sees the threads', async () => {
    const s = await setup();
    const c = await s.viewer.agent.post(s.base).send(comment('Zašto ovako?')).expect(201);
    expect(c.body.comment).toMatchObject({
      body: 'Zašto ovako?',
      quote: 'Tekst',
      state: 'open',
      parentId: null,
      fileId: null,
      author: { id: s.viewer.user.id },
    });
    const r = await s.student.agent
      .post(`${s.base}/${c.body.comment.id}/replies`)
      .send({ body: 'Zato.' })
      .expect(201);
    expect(r.body.comment.parentId).toBe(c.body.comment.id);
    // No replies to replies, no empty comments, no bad anchors.
    await s.owner.agent
      .post(`${s.base}/${r.body.comment.id}/replies`)
      .send({ body: 'x' })
      .expect(400);
    await s.owner.agent.post(s.base).send(comment('')).expect(400);
    await s.owner.agent
      .post(s.base)
      .send(comment('x', { anchorStart: '<script>' }))
      .expect(400);

    const list = await s.owner.agent.get(s.base).expect(200);
    expect(list.body.items).toHaveLength(2);
    await s.outsider.agent.get(s.base).expect(404);
    await s.outsider.agent.post(s.base).send(comment('x')).expect(404);
  });

  it('only authors edit; moderators delete anyone’s comment (audited)', async () => {
    const s = await setup();
    const c = await s.student.agent.post(s.base).send(comment('Moje')).expect(201);
    const url = `${s.base}/${c.body.comment.id}`;
    await s.viewer.agent.patch(url).send({ body: 'tuđe' }).expect(403);
    await s.student.agent.patch(url).send({ body: 'Moje, ispravljeno' }).expect(200);
    await s.viewer.agent.delete(url).expect(403);
    await s.owner.agent.delete(url).expect(204);
    expect((await s.owner.agent.get(s.base)).body.items).toHaveLength(0);
    const audit = await t.pool.query(
      `select action from audit_log where entity_id = $1 and action like 'comment.%'`,
      [s.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['comment.delete']);
  });

  it('threads are resolved by their author or by people who edit the text', async () => {
    const s = await setup();
    const mine = await s.viewer.agent.post(s.base).send(comment('Pitanje')).expect(201);
    const other = await s.student.agent.post(s.base).send(comment('Drugo')).expect(201);
    await s.viewer.agent.post(`${s.base}/${other.body.comment.id}/resolve`).expect(403);
    const done = await s.viewer.agent.post(`${s.base}/${mine.body.comment.id}/resolve`).expect(200);
    expect(done.body.comment).toMatchObject({
      state: 'resolved',
      resolvedBy: { id: s.viewer.user.id },
    });
    const again = await s.student.agent
      .post(`${s.base}/${mine.body.comment.id}/reopen`)
      .expect(200);
    expect(again.body.comment).toMatchObject({ state: 'open', resolvedBy: null });
  });

  it('suggestions can be rejected or withdrawn, but not accepted twice', async () => {
    const s = await setup();
    const sug = await s.owner.agent
      .post(s.base)
      .send(comment('', { suggestion: 'Bolji tekst' }))
      .expect(201);
    const url = `${s.base}/${sug.body.comment.id}`;
    await s.viewer.agent.post(`${url}/reject`).expect(403);
    await s.viewer.agent.post(`${url}/accept`).expect(403);
    const rej = await s.student.agent.post(`${url}/reject`).expect(200);
    expect(rej.body.comment.state).toBe('rejected');
    await s.student.agent.post(`${url}/reject`).expect(400);
    // A plain comment is no suggestion.
    const plain = await s.owner.agent.post(s.base).send(comment('x')).expect(201);
    await s.owner.agent.post(`${s.base}/${plain.body.comment.id}/accept`).expect(400);
  });

  it('comments on a project file go with it', async () => {
    const s = await setup();
    const f = await s.owner.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'uvod.tex', content: 'Uvod' })
      .expect(201);
    const img = await s.owner.agent
      .post(`/api/documents/${s.id}/files`)
      .attach(
        'file',
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64',
        ),
        'a.png',
      )
      .expect(201);
    await s.owner.agent
      .post(s.base)
      .send(comment('slika', { fileId: img.body.file.id }))
      .expect(400);
    await s.owner.agent
      .post(s.base)
      .send(comment('na uvodu', { fileId: f.body.file.id }))
      .expect(201);
    await s.owner.agent.delete(`/api/documents/${s.id}/files/${f.body.file.id}`).expect(204);
    expect((await s.owner.agent.get(s.base)).body.items).toHaveLength(0);
  });
});
