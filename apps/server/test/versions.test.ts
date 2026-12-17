import { describe, expect, it } from 'vitest';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp();

async function setup() {
  const type = await createDocumentType(t);
  const owner = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const outsider = await createUser(t, 'student');
  const doc = await owner.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id, latexContent: 'v1 tekst' })
    .expect(201);
  const id = doc.body.document.id as number;
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  return { id, owner, student, outsider };
}

describe('versions', () => {
  it('mentors save numbered snapshots of the current text', async () => {
    const s = await setup();
    const v1 = await s.owner.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ label: 'Prva verzija' })
      .expect(201);
    await s.student.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'v2 tekst' })
      .expect(204);
    const v2 = await s.owner.agent.post(`/api/documents/${s.id}/versions`).send({}).expect(201);
    expect(v1.body.version).toMatchObject({
      versionNumber: 1,
      label: 'Prva verzija',
      hasPdf: false,
    });
    expect(v2.body.version.versionNumber).toBe(2);

    const list = await s.student.agent.get(`/api/documents/${s.id}/versions`).expect(200);
    expect(list.body.items.map((v: { versionNumber: number }) => v.versionNumber)).toEqual([2, 1]);
    const detail = await s.student.agent
      .get(`/api/documents/${s.id}/versions/${v1.body.version.id}`)
      .expect(200);
    expect(detail.body.version.latexSnapshot).toBe('v1 tekst');
  });

  it('students cannot save official versions', async () => {
    const s = await setup();
    await s.student.agent.post(`/api/documents/${s.id}/versions`).send({}).expect(403);
  });

  it('concurrent saves get distinct version numbers', async () => {
    const s = await setup();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        s.owner.agent.post(`/api/documents/${s.id}/versions`).send({}),
      ),
    );
    const numbers = results.map((r) => r.body.version.versionNumber).sort();
    expect(numbers).toEqual([1, 2, 3, 4, 5]);
  });

  it('restoring a version puts its text back', async () => {
    const s = await setup();
    const v1 = await s.owner.agent.post(`/api/documents/${s.id}/versions`).send({}).expect(201);
    await s.student.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'pokvareno' })
      .expect(204);
    const res = await s.student.agent
      .post(`/api/documents/${s.id}/versions/${v1.body.version.id}/restore`)
      .expect(200);
    expect(res.body.document.latexContent).toBe('v1 tekst');
  });

  it('a version without a PDF answers 404 for the PDF; outsiders see nothing', async () => {
    const s = await setup();
    const v1 = await s.owner.agent.post(`/api/documents/${s.id}/versions`).send({}).expect(201);
    await s.owner.agent
      .get(`/api/documents/${s.id}/versions/${v1.body.version.id}/pdf`)
      .expect(404);
    await s.outsider.agent.get(`/api/documents/${s.id}/versions`).expect(404);
  });
});
