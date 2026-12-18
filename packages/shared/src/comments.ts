import { z } from 'zod';
import { publicUserSchema } from './users.js';

export const commentStateSchema = z.enum(['open', 'resolved', 'accepted', 'rejected']);
export type CommentState = z.infer<typeof commentStateSchema>;

/** A Yjs relative position, base64 encoded: moves with the text as it is edited. */
const anchorSchema = z
  .string()
  .max(600)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Neispravno sidro komentara');

export const documentCommentSchema = z.object({
  id: z.number().int(),
  documentId: z.number().int(),
  /** Project file the comment is on; null for the main text. */
  fileId: z.number().int().nullable(),
  /** Replies point at the comment that started the thread. */
  parentId: z.number().int().nullable(),
  author: publicUserSchema.nullable(),
  body: z.string(),
  anchorStart: z.string().nullable(),
  anchorEnd: z.string().nullable(),
  /** The commented text as it was when the comment was made. */
  quote: z.string().nullable(),
  /** Proposed replacement for the quoted text (a suggested change). */
  suggestion: z.string().nullable(),
  state: commentStateSchema,
  resolvedBy: publicUserSchema.nullable(),
  resolvedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentComment = z.infer<typeof documentCommentSchema>;

export const MAX_COMMENT_LENGTH = 5000;

export const createCommentSchema = z
  .object({
    body: z.string().trim().max(MAX_COMMENT_LENGTH).default(''),
    fileId: z.number().int().positive().nullable().default(null),
    anchorStart: anchorSchema,
    anchorEnd: anchorSchema,
    quote: z.string().max(20_000),
    suggestion: z.string().max(20_000).nullable().default(null),
  })
  .refine((c) => c.body.length > 0 || c.suggestion !== null, {
    message: 'Komentar ne smije biti prazan',
    path: ['body'],
  });
export type CreateComment = z.input<typeof createCommentSchema>;

export const replyCommentSchema = z.object({
  body: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
});
export const updateCommentSchema = replyCommentSchema;
