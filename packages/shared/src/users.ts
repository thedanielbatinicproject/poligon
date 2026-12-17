import { z } from 'zod';
import { emailSchema } from './auth.js';
import { paginationQuerySchema } from './common.js';
import { languageSchema, userRoleSchema } from './roles.js';

const nameSchema = z.string().trim().min(1).max(100);

/** What any logged-in user may see about another user. Email only for mentors and admins. */
export const publicUserSchema = z.object({
  id: z.number().int(),
  firstName: z.string(),
  lastName: z.string(),
  displayName: z.string(),
  role: userRoleSchema,
  avatarUrl: z.string().nullable(),
  email: z.string().optional(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

export const userDirectoryQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  role: userRoleSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type UserDirectoryQuery = z.infer<typeof userDirectoryQuerySchema>;

export const updateProfileRequestSchema = z
  .object({
    firstName: nameSchema,
    lastName: nameSchema,
    displayName: z.string().trim().max(200).nullable(),
    preferredLanguage: languageSchema,
  })
  .partial();
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

/* ------------------------------------------------------------------- admin */

export const adminUserSchema = z.object({
  id: z.number().int(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  displayName: z.string().nullable(),
  role: userRoleSchema,
  preferredLanguage: languageSchema,
  emailVerified: z.boolean(),
  disabled: z.boolean(),
  hasLocalPassword: z.boolean(),
  hasGoogle: z.boolean(),
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUserListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  role: userRoleSchema.optional(),
  disabled: z.enum(['true', 'false']).optional(),
});
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminCreateUserRequestSchema = z.object({
  email: emailSchema,
  firstName: nameSchema,
  lastName: nameSchema,
  role: userRoleSchema.default('user'),
  /** Email the user a link to set their password. */
  sendInvite: z.boolean().default(true),
});
export type AdminCreateUserRequest = z.input<typeof adminCreateUserRequestSchema>;

export const adminUpdateUserRequestSchema = z
  .object({
    email: emailSchema,
    firstName: nameSchema,
    lastName: nameSchema,
    displayName: z.string().trim().max(200).nullable(),
    role: userRoleSchema,
    preferredLanguage: languageSchema,
    disabled: z.boolean(),
  })
  .partial();
export type AdminUpdateUserRequest = z.infer<typeof adminUpdateUserRequestSchema>;

export const bulkRoleRequestSchema = z.object({
  userIds: z.array(z.number().int().positive()).min(1).max(500),
  role: userRoleSchema,
});
export type BulkRoleRequest = z.infer<typeof bulkRoleRequestSchema>;

export const userSessionSchema = z.object({
  /** Not the session secret: a hash that identifies the session for revocation. */
  id: z.string(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
});
export type UserSession = z.infer<typeof userSessionSchema>;
