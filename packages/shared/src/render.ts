import { z } from 'zod';

export const texEngineSchema = z.enum(['pdflatex', 'xelatex', 'lualatex']);
export type TexEngine = z.infer<typeof texEngineSchema>;

export const renderStateSchema = z.enum(['queued', 'running', 'succeeded', 'failed']);
export type RenderState = z.infer<typeof renderStateSchema>;

/** One error or warning from the TeX log, pointing at a file and line when TeX said which. */
export const diagnosticSchema = z.object({
  severity: z.enum(['error', 'warning', 'info']),
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  message: z.string(),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;

export const documentRenderSchema = z.object({
  state: renderStateSchema,
  engine: texEngineSchema,
  requestedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  /** Short summary of why the last render failed. */
  error: z.string().nullable(),
  diagnostics: z.array(diagnosticSchema),
  /** A PDF from the last successful render exists (possibly of older text). */
  hasPdf: z.boolean(),
  /** The PDF matches the current text and files. */
  pdfUpToDate: z.boolean(),
  pdfRenderedAt: z.string().nullable(),
});
export type DocumentRender = z.infer<typeof documentRenderSchema>;

export const renderRequestSchema = z.object({
  engine: texEngineSchema.optional(),
});
export type RenderRequest = z.infer<typeof renderRequestSchema>;
