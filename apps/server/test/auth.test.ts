import { eq } from 'drizzle-orm';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { authTokens, localCredentials, sessions, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/passwords.js';
import { ORIGIN, setupTestApp, tokenFromMail } from './helpers.js';

const t = setupTestApp();
const noRegistration = setupTestApp({ LOCAL_REGISTRATION_ENABLED: 'false' });
const PASSWORD = 'correct horse battery';

async function createVerifiedUser(email = 'ana@fer.hr', password = PASSWORD) {
  const [user] = await t.db
    .insert(users)
    .values({ email, firstName: 'Ana', lastName: 'Anić', emailVerifiedAt: new Date() })
    .returning();
  await t.db
    .insert(localCredentials)
    .values({ userId: user!.id, passwordHash: await hashPassword(password) });
  return user!;
}

function login(agent: ReturnType<typeof t.agent>, email = 'ana@fer.hr', password = PASSWORD) {
  return agent.post('/api/auth/login').send({ email, password });
}

describe('registration', () => {
  it('creates an account without a password and emails a link to set one', async () => {
    await t
      .agent()
      .post('/api/auth/register')
      .send({ email: 'Novi@FER.hr', firstName: 'Novi', lastName: 'Korisnik' })
      .expect(202);

    const [user] = await t.db.select().from(users);
    expect(user?.email).toBe('novi@fer.hr');
    expect(user?.emailVerifiedAt).toBeNull();
    expect(await t.db.select().from(localCredentials)).toHaveLength(0);
    expect(t.mailer.last()?.text).toContain(`${ORIGIN}/complete-registration?token=`);
  });

  it('completing registration verifies the email, sets the password and logs in', async () => {
    const agent = t.agent();
    await agent
      .post('/api/auth/register')
      .send({ email: 'novi@fer.hr', firstName: 'N', lastName: 'K' });
    const token = tokenFromMail(t.mailer.last()?.text);

    const res = await agent
      .post('/api/auth/complete-registration')
      .send({ token, password: PASSWORD })
      .expect(200);
    expect(res.body.user).toMatchObject({
      email: 'novi@fer.hr',
      role: 'user',
      hasLocalPassword: true,
    });
    await agent.get('/api/auth/me').expect(200);

    // The link works once.
    await t
      .agent()
      .post('/api/auth/complete-registration')
      .send({ token, password: PASSWORD })
      .expect(400);
  });

  it('does not reveal that an email is taken, and notifies the owner instead', async () => {
    await createVerifiedUser();
    const res = await t
      .agent()
      .post('/api/auth/register')
      .send({ email: 'ana@fer.hr', firstName: 'X', lastName: 'Y' })
      .expect(202);
    expect(res.body).toEqual({ ok: true });
    expect(await t.db.select().from(users)).toHaveLength(1);
    expect(t.mailer.last()?.subject).toMatch(/Pokušaj registracije/);
  });

  it('rejects a weak password with a field message', async () => {
    await t
      .agent()
      .post('/api/auth/register')
      .send({ email: 'n@fer.hr', firstName: 'N', lastName: 'K' });
    const token = tokenFromMail(t.mailer.last()?.text);
    const res = await t
      .agent()
      .post('/api/auth/complete-registration')
      .send({ token, password: 'short' })
      .expect(400);
    expect(res.body.error.fields.password).toMatch(/10 znakova/);
  });

  it('can be switched off', async () => {
    await request(noRegistration.app)
      .post('/api/auth/register')
      .send({ email: 'n@fer.hr', firstName: 'N', lastName: 'K' })
      .expect(403);
  });
});

describe('login and session', () => {
  it('logs in, returns the current user and sets a hardened cookie', async () => {
    await createVerifiedUser();
    const agent = t.agent();
    const res = await login(agent).expect(200);
    expect(res.body.user).toMatchObject({ email: 'ana@fer.hr', authMethod: 'local' });

    const cookie = res.headers['set-cookie']?.[0] ?? '';
    expect(cookie).toMatch(/^poligon\.sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.firstName).toBe('Ana');
  });

  it('stores the session with the user id so it can be revoked', async () => {
    const user = await createVerifiedUser();
    await login(t.agent()).expect(200);
    const rows = await t.db.select().from(sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(user.id);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    await createVerifiedUser();
    const wrong = await login(t.agent(), 'ana@fer.hr', 'wrong password!').expect(401);
    const unknown = await login(t.agent(), 'nobody@fer.hr').expect(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('issues a new session id on login (no session fixation)', async () => {
    await createVerifiedUser();
    const agent = t.agent();
    await login(agent, 'ana@fer.hr', 'wrong password!');
    const first = await login(agent).expect(200);
    const sid1 = first.headers['set-cookie']?.[0]?.split(';')[0];
    await agent.post('/api/auth/logout').expect(204);
    const second = await login(agent).expect(200);
    const sid2 = second.headers['set-cookie']?.[0]?.split(';')[0];
    expect(sid1).not.toEqual(sid2);
  });

  it('refuses login for a disabled account and ends its existing sessions', async () => {
    const user = await createVerifiedUser();
    const agent = t.agent();
    await login(agent).expect(200);
    await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, user.id));

    await agent.get('/api/auth/me').expect(401);
    await login(t.agent()).expect(403);
  });

  it('logout ends the session', async () => {
    await createVerifiedUser();
    const agent = t.agent();
    await login(agent).expect(200);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
    expect(await t.db.select().from(sessions)).toHaveLength(0);
  });

  it('a forged or unknown cookie is not a session', async () => {
    await request(t.app)
      .get('/api/auth/me')
      .set('Cookie', 'poligon.sid=s%3Aforged.sig')
      .expect(401);
  });
});

describe('password reset', () => {
  it('resets the password, ends all sessions and the old password stops working', async () => {
    await createVerifiedUser();
    const loggedIn = t.agent();
    await login(loggedIn).expect(200);

    await t.agent().post('/api/auth/forgot-password').send({ email: 'ANA@fer.hr' }).expect(202);
    const token = tokenFromMail(t.mailer.last()?.text);
    await t
      .agent()
      .post('/api/auth/reset-password')
      .send({ token, password: 'a brand new password' })
      .expect(204);

    await loggedIn.get('/api/auth/me').expect(401);
    await login(t.agent()).expect(401);
    await login(t.agent(), 'ana@fer.hr', 'a brand new password').expect(200);
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    await t.agent().post('/api/auth/forgot-password').send({ email: 'nobody@fer.hr' }).expect(202);
    expect(t.mailer.sent).toHaveLength(0);
  });

  it('rejects an expired token', async () => {
    await createVerifiedUser();
    await t.agent().post('/api/auth/forgot-password').send({ email: 'ana@fer.hr' });
    const token = tokenFromMail(t.mailer.last()?.text);
    await t.db.update(authTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    await t
      .agent()
      .post('/api/auth/reset-password')
      .send({ token, password: 'a brand new password' })
      .expect(400);
  });

  it('only the newest reset link is valid', async () => {
    await createVerifiedUser();
    await t.agent().post('/api/auth/forgot-password').send({ email: 'ana@fer.hr' });
    const oldToken = tokenFromMail(t.mailer.last()?.text);
    await t.agent().post('/api/auth/forgot-password').send({ email: 'ana@fer.hr' });
    await t
      .agent()
      .post('/api/auth/reset-password')
      .send({ token: oldToken, password: 'a brand new password' })
      .expect(400);
  });

  it('stores only a hash of the token', async () => {
    await createVerifiedUser();
    await t.agent().post('/api/auth/forgot-password').send({ email: 'ana@fer.hr' });
    const token = tokenFromMail(t.mailer.last()?.text);
    const [row] = await t.db.select().from(authTokens);
    expect(row?.tokenHash).not.toContain(token);
  });

  it('gives an AAI-only account a password login', async () => {
    await t.db.insert(users).values({
      email: 'aai@fer.hr',
      principalName: 'aai@fer.hr',
      firstName: 'A',
      lastName: 'I',
      emailVerifiedAt: new Date(),
    });
    await t.agent().post('/api/auth/forgot-password').send({ email: 'aai@fer.hr' });
    const token = tokenFromMail(t.mailer.last()?.text);
    await t
      .agent()
      .post('/api/auth/reset-password')
      .send({ token, password: PASSWORD })
      .expect(204);
    await login(t.agent(), 'aai@fer.hr').expect(200);
  });
});

describe('change password', () => {
  it('requires the current password and keeps only the current session', async () => {
    await createVerifiedUser();
    const here = t.agent();
    const elsewhere = t.agent();
    await login(here).expect(200);
    await login(elsewhere).expect(200);

    await here
      .post('/api/auth/change-password')
      .send({ currentPassword: 'wrong password!', newPassword: 'another long password' })
      .expect(400);
    await here
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'another long password' })
      .expect(204);

    await here.get('/api/auth/me').expect(200);
    await elsewhere.get('/api/auth/me').expect(401);
  });

  it('requires login', async () => {
    await t
      .agent()
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'another long password' })
      .expect(401);
  });
});

describe('providers', () => {
  it('reports which login methods are available', async () => {
    const res = await request(t.app).get('/api/auth/providers').expect(200);
    expect(res.body).toEqual({ local: true, registration: true, saml: false });
  });

  it('SAML endpoints are 404 when SAML is not configured', async () => {
    await request(t.app).get('/api/auth/saml/login').expect(404);
  });
});
