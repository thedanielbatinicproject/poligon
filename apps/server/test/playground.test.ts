import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { TexRunner, TexRunOptions } from '../src/render/tex-runner.js';
import { createUser, setupTestApp } from './helpers.js';

const PDF = Buffer.from('%PDF-1.5\n%%EOF\n');

class FakeTex implements TexRunner {
  readonly description = 'fake';
  timeouts: number[] = [];
  async available() {
    return true;
  }
  async run({ workDir, jobName, timeoutMs }: TexRunOptions) {
    this.timeouts.push(timeoutMs);
    const tex = await fs.readFile(path.join(workDir, `${jobName}.tex`), 'utf8');
    if (tex.includes('\\fail')) {
      await fs.writeFile(
        path.join(workDir, `${jobName}.log`),
        `./${jobName}.tex:1: Undefined control sequence.\nl.1 \\fail\n`,
      );
      return { exitCode: 1, timedOut: false, output: '' };
    }
    await fs.writeFile(path.join(workDir, `${jobName}.pdf`), PDF);
    return { exitCode: 0, timedOut: false, output: '' };
  }
}

const tex = new FakeTex();
const t = setupTestApp({ PLAYGROUND_DAILY_LIMIT: '3' }, { texRunner: tex });

describe('playground', () => {
  it('lets guests compile and returns the PDF', async () => {
    const guest = t.agent();
    const res = await guest
      .post('/api/playground/compile')
      .send({ content: '\\documentclass{article}' })
      .buffer(true)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(res.body as Buffer, PDF)).toBe(0);
    expect(tex.timeouts.at(-1)).toBe(30_000);
    expect((await guest.get('/api/playground/quota').expect(200)).body).toEqual({
      unlimited: false,
      used: 1,
      limit: 3,
    });
  });

  it('returns diagnostics when the compile fails', async () => {
    const res = await t
      .agent()
      .post('/api/playground/compile')
      .send({ content: '\\fail' })
      .expect(422);
    expect(res.body).toEqual({
      error: {
        code: 'compile_failed',
        message: 'Undefined control sequence. — \\fail (linija 1)',
      },
      diagnostics: [
        {
          severity: 'error',
          file: null,
          line: 1,
          message: 'Undefined control sequence. — \\fail',
        },
      ],
    });
  });

  it('enforces the daily guest limit on the compile itself, even in parallel', async () => {
    const guest = t.agent();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => guest.post('/api/playground/compile').send({ content: 'x' })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 429, 429, 429]);
    const refused = results.find((r) => r.status === 429)!;
    expect(refused.body.error.code).toBe('playground_limit');
  });

  it('signed-in users have no daily limit', async () => {
    const user = await createUser(t, 'user');
    for (let i = 0; i < 5; i++) {
      await user.agent.post('/api/playground/compile').send({ content: 'x' }).expect(200);
    }
    expect((await user.agent.get('/api/playground/quota')).body).toEqual({ unlimited: true });
    const row = await t.pool.query('select count(*)::int as n from playground_quota');
    expect(row.rows[0].n).toBe(0);
  });

  it('rejects empty, oversized and unknown-engine requests without using the allowance', async () => {
    const guest = t.agent();
    await guest.post('/api/playground/compile').send({ content: '   ' }).expect(400);
    await guest
      .post('/api/playground/compile')
      .send({ content: 'x'.repeat(200 * 1024 + 1) })
      .expect(400);
    await guest.post('/api/playground/compile').send({ content: 'x', engine: 'tex' }).expect(400);
    expect((await guest.get('/api/playground/quota')).body.used).toBe(0);
  });

  it('still requires the app origin (no cross-site compiles)', async () => {
    const res = await request(t.app)
      .post('/api/playground/compile')
      .set('Origin', 'https://evil.example')
      .send({ content: 'x' });
    expect(res.status).toBe(403);
  });
});
