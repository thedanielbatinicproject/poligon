import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { users } from '../src/db/schema.js';
import { initialRoleFor, SamlProvider, type AaiIdentity } from '../src/modules/auth/saml.js';
import { setupTestApp } from './helpers.js';

const t = setupTestApp();
const provider = new SamlProvider(
  {
    entryPoint: 'https://login.aaiedu.hr/sso',
    issuer: 'https://poligon.test/sp',
    idpCert: 'MIIB',
    callbackUrl: 'https://poligon.test/api/auth/saml/callback',
    privateKey: undefined,
  },
  t.db,
);

const identity = (overrides: Partial<AaiIdentity> = {}): AaiIdentity => ({
  principalName: 'ana@fer.hr',
  email: 'ana@fer.hr',
  firstName: 'Ana',
  lastName: 'Anić',
  displayName: null,
  affiliations: ['student'],
  ...overrides,
});

describe('initialRoleFor', () => {
  it('never makes anyone an admin automatically', () => {
    expect(initialRoleFor(['staff'])).toBe('user');
    expect(initialRoleFor(['employee', 'staff'])).toBe('user');
  });
  it('maps faculty to mentor and students to student', () => {
    expect(initialRoleFor(['faculty', 'employee'])).toBe('mentor');
    expect(initialRoleFor(['student'])).toBe('student');
  });
});

describe('SamlProvider.upsertUser', () => {
  it('creates a verified account with the mapped role', async () => {
    const id = await provider.upsertUser(identity());
    const [user] = await t.db.select().from(users).where(eq(users.id, id));
    expect(user).toMatchObject({ role: 'student', principalName: 'ana@fer.hr' });
    expect(user?.emailVerifiedAt).not.toBeNull();
  });

  it('keeps a role an admin assigned on later logins', async () => {
    const id = await provider.upsertUser(identity());
    await t.db.update(users).set({ role: 'admin' }).where(eq(users.id, id));
    await provider.upsertUser(identity({ affiliations: ['student'], lastName: 'Novo' }));
    const [user] = await t.db.select().from(users).where(eq(users.id, id));
    expect(user).toMatchObject({ role: 'admin', lastName: 'Novo' });
  });

  it('links an existing local account with the same email', async () => {
    const [local] = await t.db
      .insert(users)
      .values({ email: 'ana@fer.hr', firstName: 'A', lastName: 'A' })
      .returning();
    const id = await provider.upsertUser(identity());
    expect(id).toBe(local!.id);
    const [user] = await t.db.select().from(users).where(eq(users.id, id));
    expect(user).toMatchObject({ principalName: 'ana@fer.hr', role: 'student' });
  });

  it('refuses a disabled account', async () => {
    const id = await provider.upsertUser(identity());
    await t.db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, id));
    await expect(provider.upsertUser(identity())).rejects.toMatchObject({ status: 403 });
  });
});
