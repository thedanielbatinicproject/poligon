import { z } from 'zod';
import { paginationQuerySchema, type Page } from './common.js';
import {
  auditQuerySchema,
  documentStatusSchema,
  documentTypeSchema,
  fileKindSchema,
  type AuditQuery,
  type FileKind,
  type DocumentStatus,
} from './documents.js';
import { languageSchema, userRoleSchema } from './roles.js';
import { publicUserSchema } from './users.js';

export const adminStatsSchema = z.object({
  users: z.object({
    total: z.number().int(),
    disabled: z.number().int(),
    byRole: z.record(userRoleSchema, z.number().int()),
    activeLast30Days: z.number().int(),
  }),
  documents: z.object({
    total: z.number().int(),
    byStatus: z.record(documentStatusSchema, z.number().int()),
  }),
  tasks: z.object({ open: z.number().int(), closed: z.number().int(), overdue: z.number().int() }),
  messagesLast7Days: z.number().int(),
  activeSessions: z.number().int(),
  files: z.object({ count: z.number().int(), bytes: z.number().int() }),
});
export type AdminStats = z.infer<typeof adminStatsSchema>;

export const renderStatusSchema = z.object({
  available: z.boolean(),
  engine: z.string().nullable(),
  queued: z.number().int(),
  running: z.number().int(),
  concurrency: z.number().int(),
  lastError: z.string().nullable(),
});
export type RenderStatus = z.infer<typeof renderStatusSchema>;

export const systemStatusSchema = z.object({
  version: z.string(),
  nodeVersion: z.string(),
  uptimeSeconds: z.number().int(),
  memoryRssBytes: z.number().int(),
  database: z.object({ sizeBytes: z.number().int(), serverVersion: z.string() }),
  storage: z.object({
    usedBytes: z.number().int(),
    diskTotalBytes: z.number().int(),
    diskFreeBytes: z.number().int(),
  }),
  render: renderStatusSchema.nullable(),
});
export type SystemStatus = z.infer<typeof systemStatusSchema>;

export const adminAuditQuerySchema = auditQuerySchema;
export type AdminAuditQuery = AuditQuery;

export const adminSessionSchema = z.object({
  id: z.string(),
  user: publicUserSchema,
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
});
export type AdminSession = z.infer<typeof adminSessionSchema>;

/* ------------------------------------------------- admin: documents, files */

const idFilter = z.coerce.number().int().positive().optional();
const boolFilter = z.enum(['true', 'false']).optional();

/** Every document, with what it holds and who works on it. */
export const adminDocumentQuerySchema = paginationQuerySchema.extend({
  /** Title, abstract, a member's name or email, or #id. */
  q: z.string().trim().max(200).optional(),
  status: documentStatusSchema.optional(),
  typeId: idFilter,
  language: languageSchema.optional(),
  /** Documents this user is a member of. */
  userId: idFilter,
  shared: boolFilter,
  graded: boolFilter,
  render: z.enum(['none', 'succeeded', 'failed']).optional(),
  sort: z
    .enum(['updated', 'created', 'title', 'size', 'files', 'versions', 'members'])
    .default('updated'),
  order: z.enum(['desc', 'asc']).default('desc'),
});
export type AdminDocumentQuery = z.input<typeof adminDocumentQuerySchema>;

export const adminDocumentSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  status: documentStatusSchema,
  type: documentTypeSchema,
  language: languageSchema,
  grade: z.number().int().nullable(),
  owners: z.array(publicUserSchema),
  mentors: z.array(publicUserSchema),
  editors: z.array(publicUserSchema),
  memberCount: z.number().int(),
  fileCount: z.number().int(),
  fileBytes: z.number().int(),
  versionCount: z.number().int(),
  openTasks: z.number().int(),
  contentLength: z.number().int(),
  shared: z.boolean(),
  render: z
    .object({
      state: z.enum(['queued', 'running', 'succeeded', 'failed']),
      engine: z.string(),
      finishedAt: z.string().nullable(),
      durationMs: z.number().int().nullable(),
      hasPdf: z.boolean(),
    })
    .nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminDocument = z.infer<typeof adminDocumentSchema>;
export type AdminDocumentPage = Page<AdminDocument> & {
  statusCounts: Record<DocumentStatus, number>;
};

/** Every uploaded file, across documents. */
export const adminFileQuerySchema = paginationQuerySchema.extend({
  /** File name or document title. */
  q: z.string().trim().max(200).optional(),
  kind: fileKindSchema.optional(),
  documentId: idFilter,
  userId: idFilter,
  /** Only files at least this big, in bytes. */
  minBytes: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['newest', 'oldest', 'largest', 'smallest', 'name']).default('newest'),
});
export type AdminFileQuery = z.input<typeof adminFileQuerySchema>;

export const adminFileSchema = z.object({
  id: z.number().int(),
  originalName: z.string(),
  mimeType: z.string(),
  kind: fileKindSchema,
  sizeBytes: z.number().int(),
  document: z.object({ id: z.number().int(), title: z.string() }),
  uploadedBy: publicUserSchema,
  createdAt: z.string(),
});
export type AdminFile = z.infer<typeof adminFileSchema>;
export type AdminFilePage = Page<AdminFile> & {
  /** Bytes of every file that matches the filters, not just this page. */
  totalBytes: number;
  kinds: Record<FileKind, { count: number; bytes: number }>;
};

/** Every saved version, across documents. */
export const adminVersionQuerySchema = paginationQuerySchema.extend({
  /** Label or document title. */
  q: z.string().trim().max(200).optional(),
  documentId: idFilter,
  userId: idFilter,
  hasPdf: boolFilter,
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  sort: z.enum(['newest', 'oldest']).default('newest'),
});
export type AdminVersionQuery = z.input<typeof adminVersionQuerySchema>;

export const adminVersionSchema = z.object({
  id: z.number().int(),
  versionNumber: z.number().int(),
  label: z.string().nullable(),
  document: z.object({ id: z.number().int(), title: z.string() }),
  createdBy: publicUserSchema,
  hasPdf: z.boolean(),
  contentLength: z.number().int(),
  createdAt: z.string(),
});
export type AdminVersion = z.infer<typeof adminVersionSchema>;

/** Activity per day for the overview chart, and the state of the last compile per document. */
export const adminActivitySchema = z.object({
  days: z.array(
    z.object({
      day: z.string(),
      newUsers: z.number().int(),
      newDocuments: z.number().int(),
      versions: z.number().int(),
      uploads: z.number().int(),
      messages: z.number().int(),
      /** Entries in the audit log. */
      events: z.number().int(),
    }),
  ),
  renders: z.object({
    queued: z.number().int(),
    succeeded: z.number().int(),
    failed: z.number().int(),
    running: z.number().int(),
    avgDurationMs: z.number().int().nullable(),
  }),
  largestDocuments: z.array(
    z.object({ id: z.number().int(), title: z.string(), bytes: z.number().int() }),
  ),
});
export type AdminActivity = z.infer<typeof adminActivitySchema>;
