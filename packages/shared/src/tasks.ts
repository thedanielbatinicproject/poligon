import { z } from 'zod';
import { paginationQuerySchema } from './common.js';
import { publicUserSchema } from './users.js';

export const taskStatusSchema = z.enum(['open', 'closed']);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const taskSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  status: taskStatusSchema,
  startsAt: z.string(),
  dueAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  /** Null for a personal task that belongs to no document. */
  document: z.object({ id: z.number().int(), title: z.string() }).nullable(),
  createdBy: publicUserSchema,
  assignedTo: publicUserSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** What the current user may do with this task. */
  permissions: z.object({ edit: z.boolean(), setStatus: z.boolean(), delete: z.boolean() }),
});
export type Task = z.infer<typeof taskSchema>;

const titleSchema = z.string().trim().min(1).max(200);
const descriptionSchema = z.string().trim().max(5000).nullable();
const dateTimeSchema = z.iso.datetime({ offset: true });

export const createTaskRequestSchema = z.object({
  title: titleSchema,
  description: descriptionSchema.default(null),
  assignedTo: z.number().int().positive().nullable().default(null),
  /** Defaults to now. */
  startsAt: dateTimeSchema.optional(),
  dueAt: dateTimeSchema.nullable().default(null),
});
export type CreateTaskRequest = z.input<typeof createTaskRequestSchema>;

export const updateTaskRequestSchema = z
  .object({
    title: titleSchema,
    description: descriptionSchema,
    assignedTo: z.number().int().positive().nullable(),
    startsAt: dateTimeSchema,
    dueAt: dateTimeSchema.nullable(),
    status: taskStatusSchema,
  })
  .partial();
export type UpdateTaskRequest = z.infer<typeof updateTaskRequestSchema>;

export const taskListQuerySchema = paginationQuerySchema.extend({
  status: taskStatusSchema.optional(),
  /** Only tasks overlapping [from, to] (for the calendar). */
  from: dateTimeSchema.optional(),
  to: dateTimeSchema.optional(),
});
export type TaskListQuery = z.input<typeof taskListQuerySchema>;

export const myTaskListQuerySchema = taskListQuerySchema.extend({
  /** assigned: tasks given to me; created: tasks I made; all: both. */
  scope: z.enum(['all', 'assigned', 'created']).default('all'),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
});
export type MyTaskListQuery = z.input<typeof myTaskListQuerySchema>;
