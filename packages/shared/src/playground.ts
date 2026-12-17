import { z } from 'zod';
import { diagnosticSchema, texEngineSchema } from './render.js';

export const PLAYGROUND_MAX_BYTES = 200 * 1024;

export const playgroundCompileRequestSchema = z.object({
  content: z
    .string()
    .refine((s) => s.trim().length > 0, 'Sadržaj je prazan')
    .refine(
      (s) => new TextEncoder().encode(s).length <= PLAYGROUND_MAX_BYTES,
      'Sadržaj je predugačak',
    ),
  engine: texEngineSchema.default('pdflatex'),
});
export type PlaygroundCompileRequest = z.input<typeof playgroundCompileRequestSchema>;

export const playgroundQuotaSchema = z.union([
  z.object({ unlimited: z.literal(true) }),
  z.object({ unlimited: z.literal(false), used: z.number().int(), limit: z.number().int() }),
]);
export type PlaygroundQuota = z.infer<typeof playgroundQuotaSchema>;

/** Body of a failed compile (HTTP 422). */
export const playgroundCompileErrorSchema = z.object({
  error: z.object({ code: z.literal('compile_failed'), message: z.string() }),
  diagnostics: z.array(diagnosticSchema),
});
export type PlaygroundCompileError = z.infer<typeof playgroundCompileErrorSchema>;
