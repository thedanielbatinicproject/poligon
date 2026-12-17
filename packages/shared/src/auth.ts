import { z } from 'zod';
import { languageSchema, userRoleSchema } from './roles.js';

const encoder = new TextEncoder();

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Neispravna email adresa' }).max(254));

/** bcrypt only uses the first 72 bytes, so longer passwords are rejected rather than truncated. */
export const passwordSchema = z
  .string()
  .min(10, { message: 'Lozinka mora imati barem 10 znakova' })
  .refine((value) => encoder.encode(value).length <= 72, {
    message: 'Lozinka je predugačka (najviše 72 bajta)',
  });

const nameSchema = z.string().trim().min(1).max(100);

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Registration collects no password: it is set from the emailed link, which proves the email. */
export const registerRequestSchema = z.object({
  email: emailSchema,
  firstName: nameSchema,
  lastName: nameSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

const tokenSchema = z.string().min(20).max(200);

/** Finish registration from the emailed link: verifies the email and sets the first password. */
export const completeRegistrationRequestSchema = z.object({
  token: tokenSchema,
  password: passwordSchema,
});
export type CompleteRegistrationRequest = z.infer<typeof completeRegistrationRequestSchema>;

export const forgotPasswordRequestSchema = z.object({ email: emailSchema });
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: tokenSchema,
  password: passwordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const authMethodSchema = z.enum(['local', 'google']);
export type AuthMethod = z.infer<typeof authMethodSchema>;

export const currentUserSchema = z.object({
  id: z.number().int(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  displayName: z.string(),
  role: userRoleSchema,
  preferredLanguage: languageSchema,
  /** Whether the account can log in with a password (drives "change password" in the UI). */
  hasLocalPassword: z.boolean(),
  avatarUrl: z.string().nullable(),
  authMethod: authMethodSchema,
});
export type CurrentUser = z.infer<typeof currentUserSchema>;

export const authProvidersSchema = z.object({
  local: z.boolean(),
  registration: z.boolean(),
  google: z.boolean(),
});
export type AuthProviders = z.infer<typeof authProvidersSchema>;
