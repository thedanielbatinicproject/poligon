import type { PublicUser, UserRole } from '@poligon/shared';
import { users } from '../../db/schema.js';

/** Columns needed to build a PublicUser. */
export const publicUserColumns = {
  id: users.id,
  firstName: users.firstName,
  lastName: users.lastName,
  displayName: users.displayName,
  role: users.role,
  avatarUrl: users.avatarUrl,
  email: users.email,
};

type PublicUserRow = {
  id: number;
  firstName: string;
  lastName: string;
  displayName: string | null;
  role: UserRole;
  avatarUrl: string | null;
  email: string;
};

/** Mentors and admins may see email addresses; everyone else sees names only. */
export function canSeeEmails(viewerRole: UserRole): boolean {
  return viewerRole === 'mentor' || viewerRole === 'admin';
}

export function toPublicUser(row: PublicUserRow, viewerRole: UserRole): PublicUser {
  return {
    id: row.id,
    firstName: row.firstName,
    lastName: row.lastName,
    displayName: row.displayName ?? `${row.firstName} ${row.lastName}`,
    role: row.role,
    avatarUrl: row.avatarUrl,
    ...(canSeeEmails(viewerRole) ? { email: row.email } : {}),
  };
}
