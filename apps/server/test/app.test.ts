import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { healthResponseSchema } from '@poligon/shared';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

const logger = pino({ level: 'silent' });
const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poligon-web-'));
fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>Poligon</title>');
afterAll(() => fs.rmSync(distDir, { recursive: true, force: true }));

const app = createApp(loadConfig({ NODE_ENV: 'test', WEB_DIST_DIR: distDir }), logger);

describe('API', () => {
  it('GET /api/health returns a valid health payload', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(healthResponseSchema.parse(res.body).status).toBe('ok');
  });

  it('unknown API routes return JSON 404, not the SPA', async () => {
    const res = await request(app).get('/api/does-not-exist').expect(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('malformed JSON returns 400', async () => {
    await request(app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{bad')
      .expect(400);
  });

  it('does not expose the framework header and sets security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });
});

describe('SPA', () => {
  it('serves index.html for client-side routes', async () => {
    const res = await request(app).get('/documents/42').expect(200);
    expect(res.text).toContain('<title>Poligon</title>');
  });

  it('does not fall back to index.html for realtime paths', async () => {
    await request(app).get('/yjs/1').expect(404);
  });
});

describe('config', () => {
  it('rejects an invalid port with a readable message', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
  });

  it('binds to localhost by default', () => {
    expect(loadConfig({}).host).toBe('127.0.0.1');
  });
});
