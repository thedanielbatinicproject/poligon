import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sanitizeFileName, sanitizeFilePath } from '../src/modules/files/file-rules.js';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const t = setupTestApp({ MAX_UPLOAD_MB: '1' });

// A real 1×1 PNG and a minimal PDF header (enough for content sniffing).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function setup() {
  const type = await createDocumentType(t);
  const owner = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const outsider = await createUser(t, 'student');
  const doc = await owner.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id })
    .expect(201);
  const id = doc.body.document.id as number;
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  await owner.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' });
  return { id, owner, student, viewer, outsider };
}

describe('sanitizeFileName', () => {
  it('keeps names LaTeX can use and strips the rest', () => {
    expect(sanitizeFileName('Slika 1 (čista).PNG')).toBe('Slika-1-cista.png');
    expect(sanitizeFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(sanitizeFileName('Đurđevac.jpg')).toBe('Durdevac.jpg');
  });
  it('rejects names without a usable stem or extension', () => {
    expect(() => sanitizeFileName('noextension')).toThrow();
    expect(() => sanitizeFileName('.png')).toThrow();
  });
});

describe('sanitizeFilePath', () => {
  it('keeps folders and cleans every part', () => {
    expect(sanitizeFilePath('Poglavlja/Uvod rada.tex')).toBe('Poglavlja/Uvod-rada.tex');
    expect(sanitizeFilePath('/a//b\\c.bib')).toBe('a/b/c.bib');
    expect(sanitizeFilePath('Čćž mapa/x.tex')).toBe('Ccz-mapa/x.tex');
  });
  it('never lets a path climb out or go too deep', () => {
    expect(() => sanitizeFilePath('../x.tex')).toThrow();
    expect(() => sanitizeFilePath('./x.tex')).toThrow();
    expect(() => sanitizeFilePath('a/b/c/d/x.tex')).toThrow();
    expect(() => sanitizeFilePath('a/')).toThrow();
  });
});

describe('project files', () => {
  it('creates text files in folders, uploads into a folder and renames', async () => {
    const s = await setup();
    const created = await s.student.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'poglavlja/uvod.tex' })
      .expect(201);
    expect(created.body.file).toMatchObject({
      name: 'poglavlja/uvod.tex',
      kind: 'tex',
      editable: true,
      sizeBytes: 0,
    });
    await s.student.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'poglavlja/uvod.tex' })
      .expect(409);
    await s.student.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'slika.png' })
      .expect(400);
    await s.viewer.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'x.tex' })
      .expect(403);

    const img = await s.student.agent
      .post(`/api/documents/${s.id}/files?folder=slike`)
      .attach('file', PNG, 'graf.png')
      .expect(201);
    expect(img.body.file).toMatchObject({ name: 'slike/graf.png', editable: false });

    const moved = await s.student.agent
      .patch(`/api/documents/${s.id}/files/${created.body.file.id}`)
      .send({ name: 'Uvod.tex' })
      .expect(200);
    expect(moved.body.file.name).toBe('Uvod.tex');
    await s.student.agent
      .patch(`/api/documents/${s.id}/files/${img.body.file.id}`)
      .send({ name: 'graf.pdf' })
      .expect(400);
    await s.student.agent
      .patch(`/api/documents/${s.id}/files/${img.body.file.id}`)
      .send({ name: 'Uvod.png' })
      .expect(200);
    await s.student.agent
      .patch(`/api/documents/${s.id}/files/${created.body.file.id}`)
      .send({ name: 'slike/../../x.tex' })
      .expect(400);

    const audit = await t.pool.query(
      `select action from audit_log where entity_id = $1 and action like 'file.%' order by id`,
      [s.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'file.create',
      'file.upload',
      'file.rename',
      'file.rename',
    ]);
  });
});

describe('uploading', () => {
  it('an editor uploads an image; members list and download it', async () => {
    const s = await setup();
    const up = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'Slika 1.png')
      .expect(201);
    expect(up.body.file).toMatchObject({
      name: 'Slika-1.png',
      kind: 'image',
      mimeType: 'image/png',
    });

    const list = await s.viewer.agent.get(`/api/documents/${s.id}/files`).expect(200);
    expect(list.body.items).toHaveLength(1);

    const dl = await s.viewer.agent.get(up.body.file.url).buffer(true).expect(200);
    expect(dl.headers['content-type']).toBe('image/png');
    expect(dl.headers['content-disposition']).toMatch(/^inline/);
    expect(dl.headers['content-security-policy']).toContain('sandbox');
    expect(Buffer.compare(dl.body as Buffer, PNG)).toBe(0);
  });

  it('stores files under random names, never the user-supplied one', async () => {
    const s = await setup();
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'slika.png')
      .expect(201);
    const shards = fs.readdirSync(t.storageDir);
    const stored = shards.flatMap((d) => fs.readdirSync(`${t.storageDir}/${d}`));
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/^[0-9a-f]{32}\.png$/);
  });

  it('rejects a file whose content does not match its extension', async () => {
    const s = await setup();
    const res = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), 'evil.png')
      .expect(400);
    expect(res.body.error.code).toBe('file_content_mismatch');
  });

  it('rejects disallowed types such as HTML and SVG', async () => {
    const s = await setup();
    for (const name of ['page.html', 'logo.svg', 'run.sh']) {
      const res = await s.student.agent
        .post(`/api/documents/${s.id}/files`)
        .attach('file', Buffer.from('x'), name)
        .expect(400);
      expect(res.body.error.code).toBe('file_type_not_allowed');
    }
  });

  it('accepts UTF-8 text sources and rejects other encodings', async () => {
    const s = await setup();
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('@article{a, title={Čćžšđ}}'), 'literatura.bib')
      .expect(201);
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from([0x63, 0xe8, 0x0a]), 'latin1.tex')
      .expect(400);
  });

  it('serves non-renderable files as downloads', async () => {
    const s = await setup();
    const up = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('\\section{A}'), 'uvod.tex')
      .expect(201);
    const dl = await s.owner.agent.get(up.body.file.url).expect(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('enforces the size limit with 413', async () => {
    const s = await setup();
    const big = Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 10, 0x20)]);
    const res = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', big, 'big.pdf')
      .expect(413);
    expect(res.body.error.code).toBe('file_too_large');
  });

  it('a name clash is a 409 unless replace=true, which keeps the id', async () => {
    const s = await setup();
    const first = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PDF, 'a.pdf')
      .expect(201);
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PDF, 'a.pdf')
      .expect(409);
    const second = await s.student.agent
      .post(`/api/documents/${s.id}/files?replace=true`)
      .attach('file', PDF, 'a.pdf')
      .expect(201);
    expect(second.body.file.id).toBe(first.body.file.id);
  });
});

describe('access control', () => {
  it('viewers cannot upload or delete; outsiders cannot even list or download', async () => {
    const s = await setup();
    const up = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'a.png')
      .expect(201);
    await s.viewer.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'b.png')
      .expect(403);
    await s.viewer.agent.delete(up.body.file.url).expect(403);
    await s.outsider.agent.get(`/api/documents/${s.id}/files`).expect(404);
    await s.outsider.agent.get(up.body.file.url).expect(404);
    await t.agent().get(up.body.file.url).expect(401);
  });

  it('a file id from another document is not served through this one', async () => {
    const s = await setup();
    const up = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'a.png')
      .expect(201);
    const other = await s.owner.agent
      .post('/api/documents')
      .send({ title: 'Drugi', typeId: (await createDocumentType(t, 'Seminar')).id })
      .expect(201);
    await s.owner.agent
      .get(`/api/documents/${other.body.document.id}/files/${up.body.file.id}`)
      .expect(404);
  });

  it('deleting a file removes it from disk; deleting the document removes all its files', async () => {
    const s = await setup();
    const a = await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PNG, 'a.png')
      .expect(201);
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', PDF, 'b.pdf')
      .expect(201);
    const count = () =>
      fs.readdirSync(t.storageDir).flatMap((d) => fs.readdirSync(`${t.storageDir}/${d}`)).length;
    expect(count()).toBe(2);
    await s.student.agent.delete(a.body.file.url).expect(204);
    expect(count()).toBe(1);
    await s.owner.agent.delete(`/api/documents/${s.id}`).expect(204);
    expect(count()).toBe(0);
  });
});
