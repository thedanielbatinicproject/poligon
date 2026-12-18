import { z } from 'zod';
import { paginationQuerySchema, type Page } from './common.js';
import { languageSchema } from './roles.js';
import { publicUserSchema } from './users.js';

export const documentStatusSchema = z.enum([
  'draft',
  'submitted',
  'under_review',
  'finished',
  'graded',
]);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

export const memberRoleSchema = z.enum(['owner', 'mentor', 'editor', 'viewer']);
export type MemberRole = z.infer<typeof memberRoleSchema>;

/** Everything a user can do to a document. The server sends the allowed subset with each document. */
export const documentActionSchema = z.enum([
  'view',
  'edit_content',
  'edit_abstract',
  'edit_details',
  'manage_members',
  'submit',
  'change_status',
  'grade',
  'create_version',
  'render',
  'create_task',
  'manage_tasks',
  'view_audit',
  'share',
  'delete',
  /** Comment on the text and reply to comments. */
  'comment',
  /** Delete anyone's comments. */
  'moderate_comments',
]);
export type DocumentAction = z.infer<typeof documentActionSchema>;

export const documentTypeSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
});
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const documentTypeInputSchema = z.object({
  name: z.string().trim().min(1).max(50),
  description: z.string().trim().max(1000).nullable().default(null),
});
export type DocumentTypeInput = z.input<typeof documentTypeInputSchema>;

export const documentMemberSchema = z.object({
  user: publicUserSchema,
  role: memberRoleSchema,
  addedAt: z.string(),
});
export type DocumentMember = z.infer<typeof documentMemberSchema>;

/** A document without its LaTeX content (lists, cards). */
export const documentSummarySchema = z.object({
  id: z.number().int(),
  title: z.string(),
  abstract: z.string().nullable(),
  status: documentStatusSchema,
  language: languageSchema,
  grade: z.number().int().nullable(),
  type: documentTypeSchema,
  createdBy: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The current user's role on the document; null for admins who are not members. */
  myRole: memberRoleSchema.nullable(),
  permissions: z.array(documentActionSchema),
  mentors: z.array(publicUserSchema),
  owners: z.array(publicUserSchema),
  /** Usually the students who write the document. */
  editors: z.array(publicUserSchema),
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;

export const documentDetailSchema = documentSummarySchema.extend({
  latexContent: z.string(),
  members: z.array(documentMemberSchema),
});
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

export const documentListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  status: documentStatusSchema.optional(),
  typeId: z.coerce.number().int().positive().optional(),
  role: memberRoleSchema.optional(),
  /** Admins only: list every document, not just their own. */
  scope: z.enum(['mine', 'all']).default('mine'),
  sort: z.enum(['updated', 'created', 'title', 'status']).default('updated'),
});
export type DocumentListQuery = z.input<typeof documentListQuerySchema>;

/** A page of documents, with how many match the other filters in each status. */
export type DocumentListPage = Page<DocumentSummary> & {
  statusCounts: Record<DocumentStatus, number>;
};

export const createDocumentRequestSchema = z.object({
  title: z.string().trim().min(1).max(255),
  typeId: z.number().int().positive(),
  abstract: z.string().trim().max(5000).nullable().default(null),
  language: languageSchema.default('hr'),
  latexContent: z.string().max(2_000_000).optional(),
});
export type CreateDocumentRequest = z.input<typeof createDocumentRequestSchema>;

export const updateDocumentRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    typeId: z.number().int().positive(),
    abstract: z.string().trim().max(5000).nullable(),
    language: languageSchema,
  })
  .partial();
export type UpdateDocumentRequest = z.infer<typeof updateDocumentRequestSchema>;

export const updateContentRequestSchema = z.object({ latexContent: z.string().max(2_000_000) });
export type UpdateContentRequest = z.infer<typeof updateContentRequestSchema>;

export const changeStatusRequestSchema = z.object({ status: documentStatusSchema });
export type ChangeStatusRequest = z.infer<typeof changeStatusRequestSchema>;

export const gradeRequestSchema = z.object({ grade: z.number().int().min(1).max(100).nullable() });
export type GradeRequest = z.infer<typeof gradeRequestSchema>;

export const addMemberRequestSchema = z.object({
  userId: z.number().int().positive(),
  role: memberRoleSchema,
});
export type AddMemberRequest = z.infer<typeof addMemberRequestSchema>;

export const changeMemberRoleRequestSchema = z.object({ role: memberRoleSchema });
export type ChangeMemberRoleRequest = z.infer<typeof changeMemberRoleRequestSchema>;

export const statusHistoryEntrySchema = z.object({
  id: z.number().int(),
  status: documentStatusSchema,
  changedBy: publicUserSchema,
  changedAt: z.string(),
});
export type StatusHistoryEntry = z.infer<typeof statusHistoryEntrySchema>;

/** A point in time from the client (local midnight of a chosen day, in ISO form). */
const instantSchema = z.string().datetime({ offset: true });
const sortSchema = z.enum(['newest', 'oldest']).default('newest');

/** Filters shared by every list of history: who, when, newest or oldest first. */
const historyQuerySchema = paginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  userId: z.coerce.number().int().positive().optional(),
  /** Inclusive. */
  from: instantSchema.optional(),
  /** Exclusive. */
  to: instantSchema.optional(),
  sort: sortSchema,
});

export const statusHistoryQuerySchema = historyQuerySchema.extend({
  status: documentStatusSchema.optional(),
});
export type StatusHistoryQuery = z.input<typeof statusHistoryQuerySchema>;

export const auditEntrySchema = z.object({
  id: z.number().int(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.number().int().nullable(),
  user: publicUserSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditQuerySchema = historyQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  entityType: z.string().trim().max(50).optional(),
  entityId: z.coerce.number().int().positive().optional(),
  /** Matches the action exactly or as a prefix ("document." matches "document.create"). */
  action: z.string().trim().max(100).optional(),
  /** Free text: action, object, details, user name or email. */
  q: z.string().trim().max(200).optional(),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

/** A page of the audit log, with every action that occurs in it (for the filter). */
export type AuditPage = Page<AuditEntry> & {
  actions: string[];
  /** Names of the users the entries' details mention (userId, assignedTo), by id. */
  userNames: Record<string, string>;
};

/* ---------------------------------------------------------------- versions */

export const documentVersionSchema = z.object({
  id: z.number().int(),
  versionNumber: z.number().int(),
  label: z.string().nullable(),
  createdBy: publicUserSchema,
  createdAt: z.string(),
  hasPdf: z.boolean(),
});
export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const documentVersionDetailSchema = documentVersionSchema.extend({
  latexSnapshot: z.string(),
});
export type DocumentVersionDetail = z.infer<typeof documentVersionDetailSchema>;

export const createVersionRequestSchema = z.object({
  label: z.string().trim().max(200).nullable().default(null),
  /** Attach the current PDF (must match the current text: compile first). */
  withPdf: z.boolean().default(false),
});
export type CreateVersionRequest = z.input<typeof createVersionRequestSchema>;

/* ------------------------------------------------------------------- files */

export const fileKindSchema = z.enum(['image', 'pdf', 'bib', 'tex', 'other']);
export type FileKind = z.infer<typeof fileKindSchema>;

export const documentFileSchema = z.object({
  id: z.number().int(),
  /** The name LaTeX uses to refer to the file, e.g. \includegraphics{slika.png}. */
  name: z.string(),
  kind: fileKindSchema,
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  uploadedBy: publicUserSchema,
  createdAt: z.string(),
  /** Where the browser can load the file (same origin, needs the session cookie). */
  url: z.string(),
  /** A text file edited live in the editor (Y.Text `file:<id>` of the document's Y.Doc). */
  editable: z.boolean(),
});
export type DocumentFile = z.infer<typeof documentFileSchema>;

/** Text files that open in the editor and are edited live by everyone. */
export const EDITABLE_EXTENSIONS = ['tex', 'bib', 'sty', 'cls', 'bst', 'txt', 'csv'] as const;

export function isEditableFileName(name: string): boolean {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return (EDITABLE_EXTENSIONS as readonly string[]).includes(ext);
}

/** Name of the shared text of an editable file inside the document's Y.Doc. */
export const fileTextName = (fileId: number) => `file:${fileId}`;

/** Folders a file may sit in, e.g. "poglavlja/uvod.tex" (at most this many levels). */
export const MAX_FILE_FOLDERS = 3;

/** A file path inside the project: folders separated by "/", the last part a file name. */
export const filePathSchema = z.string().trim().min(1).max(200);
export const createTextFileSchema = z.object({
  name: filePathSchema,
  content: z.string().max(2_000_000).optional(),
});
export const renameFileSchema = z.object({ name: filePathSchema });

/** File types that can be uploaded to a document, by extension. */
export const UPLOADABLE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'pdf',
  'bib',
  'tex',
  'sty',
  'cls',
  'bst',
  'txt',
  'csv',
] as const;
