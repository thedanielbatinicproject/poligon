import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { localCredentials, oauthAccounts, users } from '../src/db/schema.js';
import type { GoogleIdentity, GoogleOidcClient } from '../src/modules/auth/google.js';
import { hashPassword } from '../src/modules/auth/passwords.js';
import { setupTestApp } from './helpers.js';

/**
 * Stands in for Google: the authorization URL carries the state, and the "code" in the callback
 * selects which identity Google vouches for. A callback whose state does not match is rejected,
 * as the real client does.
 */
class FakeGoogle implements GoogleOidcClient {
  readonly identities = new Map<string, GoogleIdentity>();

  async authorizationUrl({ state }: { state: string }) {
    return new URL(`https://accounts.google.test/auth?state=${state}`);
  }

  async exchange(callbackUrl: URL, pending: { state: string }) {
    if (callbackUrl.searchParams.get('state') !== pending.state) throw new Error('state mismatch');
    const identity = this.identities.get(callbackUrl.searchParams.get('code') ?? '');
    if (!identity) throw new Error('invalid code');
    return identity;
  }
}

const google = new FakeGoogle();
const t = setupTestApp(
  { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' },
  { googleClient: google },
);

const identity = (overrides: Partial<GoogleIdentity> = {}): GoogleIdentity => ({
  subject: 'google-sub-1',
  email: 'ana@gmail.com',
  emailVerified: true,
  firstName: 'Ana',
  lastName: 'Anić',
  displayName: 'Ana Anić',
  avatarUrl: 'https://lh3.googleusercontent.test/a.png',
  ...overrides,
});

/** Run the whole browser flow: start login, "return" from Google with the given code. */
async function googleLogin(agent = t.agent(), code = 'code-1', stateOverride?: string) {
  const start = await agent.get('/api/auth/google/login').expect(302);
  const state = new URL(start.headers.location!).searchParams.get('state')!;
  const callback = await agent
    .get(`/api/auth/google/callback?code=${code}&state=${stateOverride ?? state}`)
    .expect(303);
  return { agent, location: callback.headers.location as string };
}

describe('Google login', () => {
  it('is advertised by /providers when configured', async () => {
    const res = await t.agent().get('/api/auth/providers').expect(200);
    expect(res.body.google).toBe(true);
  });

  it('creates a verified account with the plain user role and logs in', async () => {
    google.identities.set('code-1', identity());
    const { agent, location } = await googleLogin();
    expect(location).toBe('/');

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({
      email: 'ana@gmail.com',
      role: 'user',
      authMethod: 'google',
      hasLocalPassword: false,
      avatarUrl: 'https://lh3.googleusercontent.test/a.png',
    });
    const [account] = await t.db.select().from(oauthAccounts);
    expect(account).toMatchObject({ provider: 'google', providerUserId: 'google-sub-1' });
  });

  it('logs the same Google account into the same user next time', async () => {
    google.identities.set('code-1', identity());
    await googleLogin();
    google.identities.set('code-2', identity({ email: 'ana.new@gmail.com' }));
    await googleLogin(t.agent(), 'code-2');
    expect(await t.db.select().from(users)).toHaveLength(1);
  });

  it('links to an existing account with the same verified email and keeps its role', async () => {
    const [existing] = await t.db
      .insert(users)
      .values({
        email: 'Ana@Gmail.com',
        firstName: 'A',
        lastName: 'A',
        role: 'mentor',
        emailVerifiedAt: new Date(),
      })
      .returning();
    await t.db
      .insert(localCredentials)
      .values({ userId: existing!.id, passwordHash: await hashPassword('irrelevant pw') });

    google.identities.set('code-1', identity());
    const { agent } = await googleLogin();
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({
      id: existing!.id,
      role: 'mentor',
      hasLocalPassword: true,
    });
  });

  it('refuses a Google account whose email is not verified', async () => {
    google.identities.set('code-1', identity({ emailVerified: false }));
    const { agent, location } = await googleLogin();
    expect(location).toBe('/login?error=google_email_unverified');
    await agent.get('/api/auth/me').expect(401);
    expect(await t.db.select().from(users)).toHaveLength(0);
  });

  it('rejects a callback whose state does not match (login CSRF)', async () => {
    google.identities.set('code-1', identity());
    const { agent, location } = await googleLogin(t.agent(), 'code-1', 'forged-state');
    expect(location).toBe('/login?error=google_failed');
    await agent.get('/api/auth/me').expect(401);
  });

  it('rejects a callback that was not started from this browser', async () => {
    google.identities.set('code-1', identity());
    const res = await t.agent().get('/api/auth/google/callback?code=code-1&state=x').expect(303);
    expect(res.headers.location).toBe('/login?error=google_failed');
  });

  it('a callback cannot be replayed', async () => {
    google.identities.set('code-1', identity());
    const agent = t.agent();
    const start = await agent.get('/api/auth/google/login');
    const state = new URL(start.headers.location!).searchParams.get('state')!;
    await agent.get(`/api/auth/google/callback?code=code-1&state=${state}`).expect(303);
    await agent.post('/api/auth/logout').expect(204);
    const replay = await agent.get(`/api/auth/google/callback?code=code-1&state=${state}`);
    expect(replay.headers.location).toBe('/login?error=google_failed');
  });

  it('refuses a disabled account', async () => {
    google.identities.set('code-1', identity());
    await googleLogin();
    await t.db
      .update(users)
      .set({ disabledAt: new Date() })
      .where(eq(users.email, 'ana@gmail.com'));
    const { location } = await googleLogin();
    expect(location).toBe('/login?error=account_disabled');
  });
});
