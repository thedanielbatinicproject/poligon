import { z } from 'zod';

export const userRoleSchema = z.enum(['student', 'mentor', 'admin']);
export type UserRole = z.infer<typeof userRoleSchema>;
