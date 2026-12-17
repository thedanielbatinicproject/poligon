import { z } from 'zod';

/** 'user' is a registered account that has not been given an academic role yet. */
export const userRoleSchema = z.enum(['user', 'student', 'mentor', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const languageSchema = z.enum(['hr', 'en']);
export type Language = z.infer<typeof languageSchema>;
