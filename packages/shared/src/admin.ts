import { z } from 'zod';
import { paginationQuerySchema } from './common.js';
import { documentStatusSchema } from './documents.js';
import { userRoleSchema } from './roles.js';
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

export const adminAuditQuerySchema = paginationQuerySchema.extend({
  userId: z.coerce.number().int().positive().optional(),
  entityType: z.string().trim().max(50).optional(),
  entityId: z.coerce.number().int().positive().optional(),
  /** Matches the action exactly or as a prefix ("document." matches "document.create"). */
  action: z.string().trim().max(100).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type AdminAuditQuery = z.input<typeof adminAuditQuerySchema>;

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
