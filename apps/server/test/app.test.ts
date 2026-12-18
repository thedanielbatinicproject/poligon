import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '@poligon/shared';
import { loadConfig } from '../src/config/env.js';
import { ORIGIN, setupTestApp } from './helpers.js';

const { app } = setupTestApp();

describe('API', () => {
  it('GET /api/health returns a valid health payload', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(healthResponseSchema.parse(res.body).status).toBe('ok');
  });

  it('API answers may not be cached by proxies or the browser', async () => {
    for (const path of ['/api/health', '/api/auth/me', '/api/does-not-exist']) {
      const res = await request(app).get(path);
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('the running revision comes from APP_REVISION', () => {
    expect(loadConfig({ NODE_ENV: 'test', APP_REVISION: 'abc123\n' }).revision).toBe('abc123');
  });

  it('unknown API routes return JSON 404, not the SPA', async () => {
    const res = await request(app).get('/api/does-not-exist').expect(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('malformed JSON returns 400', async () => {
    await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad')
      .expect(400);
  });

  it('does not expose the framework header and sets security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('rejects state-changing requests from another origin', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.hr', password: 'x' })
      .expect(403);
    expect(res.body.error.code).toBe('bad_origin');
  });

  it('accepts requests from its own origin', async () => {
    await request(app)
      .post('/api/auth/forgot-password')
      .set('Origin', ORIGIN)
      .send({ email: 'nobody@example.com' })
      .expect(202);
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

  it('refuses to start in production without a strong session secret', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', PUBLIC_URL: 'https://poligon.live', MAIL_HOST: 'smtp' }),
    ).toThrow(/SESSION_SECRET/);
  });

  it('requires both Google settings together', () => {
    expect(() => loadConfig({ GOOGLE_CLIENT_ID: 'id' })).toThrow(/GOOGLE/);
  });

  it('uses secure cookies when served over https', () => {
    expect(loadConfig({ PUBLIC_URL: 'https://poligon.live' }).session.secureCookie).toBe(true);
  });
});
