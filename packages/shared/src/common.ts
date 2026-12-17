import { z } from 'zod';

export const idSchema = z.coerce.number().int().positive();

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
