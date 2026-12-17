import type { z } from 'zod';

/** Parse a request body; a ZodError becomes a 400 with per-field messages in the error handler. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  return schema.parse(body);
}
