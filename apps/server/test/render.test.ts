import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { TexRunner, TexRunOptions } from '../src/render/tex-runner.js';
import type { AppEvent } from '../src/realtime/events.js';
import { createDocumentType, createUser, setupTestApp } from './helpers.js';

const PDF = Buffer.from('%PDF-1.5\n% fake\n%%EOF\n');
const SYNCTEX = readFileSync(path.join(__dirname, 'fixtures/sample.synctex'), 'utf8');

/** Pretends to be TeX: "\fail" in the text fails with a log; anything else makes a PDF. */
class FakeTex implements TexRunner {
  readonly description = 'fake';
  runs: { engine: string; files: string[] }[] = [];
  async available() {
    return true;
  }
  async run({ workDir, jobName, engine }: TexRunOptions) {
    const tex = await fs.readFile(path.join(workDir, `${jobName}.tex`), 'utf8');
    const entries = (await fs.readdir(workDir, { recursive: true })) as string[];
    this.runs.push({ engine, files: entries.sort() });
    if (tex.includes('\\fail')) {
      await fs.writeFile(
        path.join(workDir, `${jobName}.log`),
        `./${jobName}.tex:3: Undefined control sequence.\nl.3 \\fail\n`,
      );
      return { exitCode: 12, timedOut: false, output: '' };
    }
    await fs.writeFile(path.join(workDir, `${jobName}.pdf`), PDF);
    await fs.writeFile(path.join(workDir, `${jobName}.aux`), `\\relax % ${engine}`);
    await fs.writeFile(
      path.join(workDir, `${jobName}.synctex.gz`),
      gzipSync(SYNCTEX.replaceAll('WORKDIR', workDir)),
    );
    return { exitCode: 0, timedOut: false, output: '' };
  }
}

const tex = new FakeTex();
const t = setupTestApp({}, { texRunner: tex });

async function setup() {
  tex.runs = [];
  t.render.forgetLeftovers();
  const type = await createDocumentType(t);
  const mentor = await createUser(t, 'mentor');
  const student = await createUser(t, 'student');
  const viewer = await createUser(t, 'student');
  const doc = await mentor.agent
    .post('/api/documents')
    .send({ title: 'Rad', typeId: type.id, latexContent: '\\documentclass{article}' })
    .expect(201);
  const id = doc.body.document.id as number;
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: student.user.id, role: 'editor' });
  await mentor.agent
    .post(`/api/documents/${id}/members`)
    .send({ userId: viewer.user.id, role: 'viewer' });
  return { id, mentor, student, viewer };
}

describe('SyncTeX', () => {
  it('maps PDF points and source lines of the latest PDF, for members only', async () => {
    const s = await setup();
    const base = `/api/documents/${s.id}/render/synctex`;
    expect((await s.viewer.agent.get(`${base}/forward?line=4`).expect(200)).body.boxes).toEqual([]);
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    const status = await s.viewer.agent.get(`/api/documents/${s.id}/render`).expect(200);
    expect(status.body.render.hasSynctex).toBe(true);
    // The SyncTeX data is not left among the kept auxiliary files.
    expect(tex.runs[0]!.files).not.toContain('poligon-root.synctex.gz');

    const fwd = await s.viewer.agent.get(`${base}/forward?line=4`).expect(200);
    expect(fwd.body.boxes[0]).toMatchObject({ page: 1 });
    const inc = await s.viewer.agent.get(`${base}/forward?file=ch/uvod.tex&line=3`).expect(200);
    expect(inc.body.boxes).toHaveLength(1);
    const inv = await s.viewer.agent.get(`${base}/inverse?page=1&x=140&y=190`).expect(200);
    expect(inv.body.place).toEqual({ file: 'ch/uvod.tex', line: 3 });

    await s.viewer.agent.get(`${base}/inverse?page=0&x=1&y=1`).expect(400);
    const outsider = await createUser(t, 'student');
    await outsider.agent.get(`${base}/forward?line=1`).expect(404);

    // A recompile replaces the stored SyncTeX data with the new one.
    const key1 = (
      await t.pool.query('select synctex_storage_key from document_renders where document_id=$1', [
        s.id,
      ])
    ).rows[0].synctex_storage_key as string;
    await s.mentor.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'drugo' })
      .expect(204);
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    expect(await t.storage.exists(key1)).toBe(false);
  });
});

describe('rendering', () => {
  it('compiles in the background, stores the PDF and reports it up to date', async () => {
    const s = await setup();
    const events: AppEvent[] = [];
    const stop = t.events.subscribe((e) => events.push(e));
    await s.student.agent.get(`/api/documents/${s.id}/pdf`).expect(404);

    const started = await s.student.agent
      .post(`/api/documents/${s.id}/render`)
      .send({})
      .expect(202);
    expect(started.body.render).toMatchObject({ state: 'queued', engine: 'pdflatex' });
    await t.render.idle();
    stop();

    const status = await s.viewer.agent.get(`/api/documents/${s.id}/render`).expect(200);
    expect(status.body.render).toMatchObject({
      state: 'succeeded',
      error: null,
      hasPdf: true,
      pdfUpToDate: true,
    });
    const pdf = await s.viewer.agent.get(`/api/documents/${s.id}/pdf`).buffer(true).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(Buffer.compare(pdf.body as Buffer, PDF)).toBe(0);

    const states = events
      .filter((e) => e.type === 'render.updated')
      .map((e) => (e.type === 'render.updated' ? e.render.state : null));
    expect(states).toEqual(['queued', 'running', 'succeeded']);
  });

  it('does not recompile unchanged text; edits make the PDF outdated', async () => {
    const s = await setup();
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    const again = await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({}).expect(202);
    expect(again.body.render.state).toBe('succeeded');
    expect(tex.runs).toHaveLength(1);

    await s.student.agent
      .put(`/api/documents/${s.id}/content`)
      .send({ latexContent: 'novo' })
      .expect(204);
    const status = await s.student.agent.get(`/api/documents/${s.id}/render`);
    expect(status.body.render.pdfUpToDate).toBe(false);
    // A different engine is a different PDF too.
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({ engine: 'xelatex' });
    await t.render.idle();
    expect(tex.runs.at(-1)!.engine).toBe('xelatex');
  });

  it('a failed compile keeps the previous PDF and reports the error with its line', async () => {
    const s = await setup();
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    await s.mentor.agent.put(`/api/documents/${s.id}/content`).send({ latexContent: 'x \\fail' });
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();

    const status = await s.mentor.agent.get(`/api/documents/${s.id}/render`).expect(200);
    expect(status.body.render).toMatchObject({
      state: 'failed',
      error: 'Undefined control sequence. — \\fail (linija 3)',
      hasPdf: true,
      pdfUpToDate: false,
      diagnostics: [{ severity: 'error', file: null, line: 3 }],
    });
    await s.mentor.agent.get(`/api/documents/${s.id}/pdf`).expect(200);
    const log = await s.mentor.agent.get(`/api/documents/${s.id}/render/log`).expect(200);
    expect(log.text).toContain('Undefined control sequence');
  });

  it('keeps the auxiliary files for the next compile of the same document and engine', async () => {
    const s = await setup();
    const typeId = (await s.mentor.agent.get(`/api/documents/${s.id}`)).body.document.type.id;
    const other = (
      await s.mentor.agent.post('/api/documents').send({ title: 'Drugi', typeId }).expect(201)
    ).body.document as { id: number };
    const compile = async (id: number, latexContent: string, engine = 'pdflatex') => {
      await s.mentor.agent.put(`/api/documents/${id}/content`).send({ latexContent });
      await s.mentor.agent.post(`/api/documents/${id}/render`).send({ engine });
      await t.render.idle();
      return tex.runs.at(-1)!.files;
    };
    expect(await compile(s.id, 'a')).toEqual(['poligon-root.tex']);
    expect(await compile(s.id, 'b')).toEqual(['poligon-root.aux', 'poligon-root.tex']);
    // Not another document's, not another engine's.
    expect(await compile(other.id, 'c')).toEqual(['poligon-root.tex']);
    expect(await compile(s.id, 'd', 'xelatex')).toEqual(['poligon-root.tex']);
    // A failed compile forgets them: its .aux may be broken.
    await compile(s.id, 'e \\fail');
    expect(await compile(s.id, 'f')).toEqual(['poligon-root.tex']);
  });

  it('copies the uploaded files next to the text, except reserved names', async () => {
    const s = await setup();
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('@misc{a}'), 'literatura.bib')
      .expect(201);
    await s.student.agent
      .post(`/api/documents/${s.id}/files`)
      .attach('file', Buffer.from('% hijack'), 'poligon-root.tex')
      .expect(201);
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    expect(tex.runs[0]!.files).toEqual(['literatura.bib', 'poligon-root.tex']);

    // Files in folders keep their folders, so \\input{poglavlja/uvod} finds them.
    await s.student.agent
      .post(`/api/documents/${s.id}/files/text`)
      .send({ name: 'poglavlja/uvod.tex', content: 'Uvod' })
      .expect(201);
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    expect(tex.runs[1]!.files).toEqual(
      expect.arrayContaining(['poglavlja', 'poglavlja/uvod.tex', 'literatura.bib']),
    );
    const status = await s.mentor.agent.get(`/api/documents/${s.id}/render`);
    expect(status.body.render.diagnostics).toContainEqual(
      expect.objectContaining({ file: 'poligon-root.tex', severity: 'warning' }),
    );
  });

  it('viewers read the PDF but cannot compile; outsiders see nothing', async () => {
    const s = await setup();
    const outsider = await createUser(t, 'student');
    await s.viewer.agent.post(`/api/documents/${s.id}/render`).send({}).expect(403);
    await outsider.agent.get(`/api/documents/${s.id}/render`).expect(404);
    await outsider.agent.post(`/api/documents/${s.id}/render`).send({}).expect(404);
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({ engine: 'tex' }).expect(400);
  });

  it('a version can carry the PDF only while it matches the text', async () => {
    const s = await setup();
    const outdated = await s.mentor.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ withPdf: true });
    expect(outdated.status).toBe(409);
    expect(outdated.body.error.code).toBe('pdf_outdated');

    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    const version = await s.mentor.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ label: 'Predano', withPdf: true })
      .expect(201);
    expect(version.body.version.hasPdf).toBe(true);
    const pdf = await s.student.agent
      .get(`/api/documents/${s.id}/versions/${version.body.version.id}/pdf`)
      .buffer(true)
      .expect(200);
    expect(Buffer.compare(pdf.body as Buffer, PDF)).toBe(0);
    // Students cannot save versions, with or without a PDF.
    await s.student.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ withPdf: true })
      .expect(403);
  });

  it('deleting the document removes its PDFs from disk', async () => {
    const s = await setup();
    await s.mentor.agent.post(`/api/documents/${s.id}/render`).send({});
    await t.render.idle();
    await s.mentor.agent
      .post(`/api/documents/${s.id}/versions`)
      .send({ withPdf: true })
      .expect(201);
    const count = async () => {
      let n = 0;
      for (const dir of await fs.readdir(t.storageDir))
        n += (await fs.readdir(path.join(t.storageDir, dir))).length;
      return n;
    };
    expect(await count()).toBe(3); // PDF, its SyncTeX data and the version PDF;
    await s.mentor.agent.delete(`/api/documents/${s.id}`).expect(204);
    expect(await count()).toBe(0);
  });

  it('admins see the render status', async () => {
    const admin = await createUser(t, 'admin');
    await t.render.checkAvailability();
    const res = await admin.agent.get('/api/admin/system').expect(200);
    expect(res.body.render).toMatchObject({
      available: true,
      engine: 'fake',
      queued: 0,
      running: 0,
    });
  });
});

describe('public share links', () => {
  it('owners turn a link on; anyone opens the latest PDF; replacing or turning off kills it', async () => {
    const s = await setup();
    const anon = t.agent();
    expect(
      (await s.mentor.agent.get(`/api/documents/${s.id}/share`).expect(200)).body.token,
    ).toBeNull();

    const on = await s.mentor.agent.post(`/api/documents/${s.id}/share`).expect(200);
    const token = on.body.token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect((await s.mentor.agent.get(`/api/documents/${s.id}/share`).expect(200)).body.token).toBe(
      token,
    );

    // No PDF yet: the link exists but shows the "not available" page.
    const missing = await anon.get(`/d/${token}`).expect(404);
    expect(missing.headers['content-type']).toMatch(/html/);

    await s.student.agent.post(`/api/documents/${s.id}/render`).send({}).expect(202);
    await t.render.idle();
    const pdf = await anon.get(`/d/${token}`).buffer(true).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^inline; filename="Rad\.pdf"/);
    expect(pdf.headers['content-security-policy']).toContain('sandbox');
    expect(Buffer.from(pdf.body as Buffer).equals(PDF)).toBe(true);

    const renewed = await s.mentor.agent.post(`/api/documents/${s.id}/share`).expect(200);
    expect(renewed.body.token).not.toBe(token);
    await anon.get(`/d/${token}`).expect(404);
    await anon.get(`/d/${renewed.body.token}`).expect(200);

    await s.mentor.agent.delete(`/api/documents/${s.id}/share`).expect(204);
    await anon.get(`/d/${renewed.body.token}`).expect(404);
    await anon.get('/d/short').expect(404);

    const audit = await s.mentor.agent
      .get(`/api/documents/${s.id}/audit-log?action=document.`)
      .expect(200);
    expect(audit.body.actions).toEqual(
      expect.arrayContaining(['document.share', 'document.unshare']),
    );
  });

  it('editors and viewers cannot manage the link', async () => {
    const s = await setup();
    await s.student.agent.get(`/api/documents/${s.id}/share`).expect(403);
    await s.student.agent.post(`/api/documents/${s.id}/share`).expect(403);
    await s.viewer.agent.delete(`/api/documents/${s.id}/share`).expect(403);
    const outsider = await createUser(t, 'mentor');
    await outsider.agent.post(`/api/documents/${s.id}/share`).expect(404);
  });
});
