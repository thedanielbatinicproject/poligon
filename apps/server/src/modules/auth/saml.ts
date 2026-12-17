import { SAML, ValidateInResponseTo, type Profile } from '@node-saml/node-saml';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { UserRole } from '@poligon/shared';
import type { SamlConfig } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { users } from '../../db/schema.js';
import { HttpError } from '../../http/errors.js';

/** AAI@EduHr attribute OIDs. */
export const AAI_OID = {
  email: 'urn:oid:0.9.2342.19200300.100.1.3',
  givenName: 'urn:oid:2.5.4.42',
  surname: 'urn:oid:2.5.4.4',
  displayName: 'urn:oid:2.16.840.1.113730.3.1.241',
  principalName: 'urn:oid:1.3.6.1.4.1.5923.1.1.1.6',
  affiliation: 'urn:oid:1.3.6.1.4.1.5923.1.1.1.1',
} as const;

export type AaiIdentity = {
  principalName: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string | null;
  affiliations: string[];
};

function attr(profile: Profile, oid: string): string[] {
  const value = (profile as Record<string, unknown>)[oid];
  if (Array.isArray(value)) return value.map(String);
  return value == null ? [] : [String(value)];
}

export function identityFromProfile(profile: Profile): AaiIdentity {
  const principalName = attr(profile, AAI_OID.principalName)[0] ?? profile.nameID;
  const email = attr(profile, AAI_OID.email)[0];
  if (!principalName || !email) {
    throw new HttpError(
      400,
      'AAI@EduHr odgovor ne sadrži potrebne podatke',
      'saml_missing_attributes',
    );
  }
  return {
    principalName,
    email: email.toLowerCase(),
    firstName: attr(profile, AAI_OID.givenName)[0] ?? '',
    lastName: attr(profile, AAI_OID.surname)[0] ?? '',
    displayName: attr(profile, AAI_OID.displayName)[0] ?? null,
    affiliations: attr(profile, AAI_OID.affiliation).map((a) => a.toLowerCase()),
  };
}

/**
 * Role for a NEW account created from AAI@EduHr. Admin is never granted automatically (v2 made
 * every 'staff' member an admin); existing accounts keep whatever role an admin gave them.
 */
export function initialRoleFor(affiliations: string[]): UserRole {
  if (affiliations.includes('faculty')) return 'mentor';
  if (affiliations.includes('student')) return 'student';
  return 'user';
}

export class SamlProvider {
  private readonly saml: SAML;

  constructor(
    private readonly config: SamlConfig,
    private readonly db: Database,
  ) {
    this.saml = new SAML({
      entryPoint: config.entryPoint,
      issuer: config.issuer,
      idpCert: config.idpCert,
      callbackUrl: config.callbackUrl,
      ...(config.privateKey ? { privateKey: config.privateKey } : {}),
      identifierFormat: null,
      audience: config.issuer,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      // Request ids are kept in this process's memory; the callback cannot rely on the session
      // cookie because the IdP posts cross-site and the cookie is SameSite=Lax.
      validateInResponseTo: ValidateInResponseTo.always,
      acceptedClockSkewMs: 60_000,
    });
  }

  loginUrl(): Promise<string> {
    return this.saml.getAuthorizeUrlAsync('', undefined, {});
  }

  metadata(): string {
    return this.saml.generateServiceProviderMetadata(null, null);
  }

  /** Validate the IdP's POST and return the local user id (creating or linking the account). */
  async handleCallback(body: Record<string, string>): Promise<number> {
    let profile: Profile | null;
    try {
      ({ profile } = await this.saml.validatePostResponseAsync(body));
    } catch {
      throw new HttpError(401, 'Prijava putem AAI@EduHr nije uspjela', 'saml_invalid');
    }
    if (!profile) throw new HttpError(401, 'Prijava putem AAI@EduHr nije uspjela', 'saml_invalid');
    return this.upsertUser(identityFromProfile(profile));
  }

  async upsertUser(identity: AaiIdentity): Promise<number> {
    const profileFields = {
      firstName: identity.firstName,
      lastName: identity.lastName,
      displayName: identity.displayName,
      affiliation: identity.affiliations.join(',') || null,
      lastLoginAt: new Date(),
    };

    const byPrincipal = await this.db
      .select({ id: users.id, disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.principalName, identity.principalName))
      .limit(1);
    let userId = byPrincipal[0]?.id;
    if (byPrincipal[0]?.disabledAt)
      throw new HttpError(403, 'Račun je onemogućen', 'account_disabled');

    if (userId === undefined) {
      // Link an existing account with the same email (e.g. a local account) that has no AAI identity.
      const linked = await this.db
        .update(users)
        .set({ principalName: identity.principalName })
        .where(and(sql`lower(${users.email}) = ${identity.email}`, isNull(users.principalName)))
        .returning({ id: users.id, disabledAt: users.disabledAt });
      if (linked[0]?.disabledAt)
        throw new HttpError(403, 'Račun je onemogućen', 'account_disabled');
      userId = linked[0]?.id;
    }

    if (userId === undefined) {
      const [created] = await this.db
        .insert(users)
        .values({
          ...profileFields,
          email: identity.email,
          principalName: identity.principalName,
          role: initialRoleFor(identity.affiliations),
          emailVerifiedAt: new Date(),
        })
        .returning({ id: users.id });
      if (!created) throw new Error('User insert returned no row');
      return created.id;
    }

    const initialRole = initialRoleFor(identity.affiliations);
    await this.db
      .update(users)
      .set({
        ...profileFields,
        emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
        // Only an account without an academic role picks one up from AAI@EduHr.
        role: sql`case when ${users.role} = 'user' then ${initialRole}::user_role else ${users.role} end`,
      })
      .where(eq(users.id, userId));
    return userId;
  }
}
