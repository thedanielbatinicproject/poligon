import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { localCredentials, users } from '../src/db/schema.js';
import { setupTestApp } from './helpers.js';

const PUBLIC = 'https://poligon.test';
const t = setupTestApp({ PUBLIC_URL: PUBLIC });

async function login(headers: Record<string, string> = {}) {
  const [user] = await t.db
    .insert(users)
    .values({ email: 'proxy@test.hr', firstName: 'A', lastName: 'B', emailVerifiedAt: new Date() })
    .returning();
  await t.db
    .insert(localCredentials)
    .values({ userId: user!.id, passwordHash: bcrypt.hashSync('lozinka za test 1', 4) });
  return request(t.app)
    .post('/api/auth/login')
    .set({ Origin: PUBLIC, ...headers })
    .send({ email: 'proxy@test.hr', password: 'lozinka za test 1' })
    .expect(200);
}

describe('behind an HTTPS proxy', () => {
  it('sets the secure session cookie even when the proxy sends no X-Forwarded-Proto', async () => {
    const res = await login();
    const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)?.[0] ?? '';
    expect(cookie).toMatch(/^poligon\.sid=/);
    expect(cookie).toMatch(/; Secure/i);
  });

  it('still honours a proxy that says the request was plain HTTP', async () => {
    const res = await login({ 'X-Forwarded-Proto': 'http' });
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
