import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

/* ------------------------------------------------------------------ helpers */

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => timestamptz('created_at').notNull().defaultNow();
const updatedAt = () =>
  timestamptz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/* -------------------------------------------------------------------- enums */

// 'user' = registered account without an academic role yet (kept from v2).
export const userRole = pgEnum('user_role', ['user', 'student', 'mentor', 'admin']);
export const language = pgEnum('language', ['hr', 'en']);
export const theme = pgEnum('theme', ['light', 'dark', 'auto']);
export const oauthProvider = pgEnum('oauth_provider', ['google']);
export const authTokenPurpose = pgEnum('auth_token_purpose', [
  'email_verification',
  'password_reset',
]);
export const documentStatus = pgEnum('document_status', [
  'draft',
  'submitted',
  'under_review',
  'finished',
  'graded',
]);
export const documentMemberRole = pgEnum('document_member_role', [
  'owner',
  'editor',
  'viewer',
  'mentor',
]);
export const texEngine = pgEnum('tex_engine', ['pdflatex', 'xelatex', 'lualatex']);
export const renderState = pgEnum('render_state', ['queued', 'running', 'succeeded', 'failed']);
export const fileKind = pgEnum('file_kind', ['image', 'pdf', 'bib', 'tex', 'other']);
export const taskStatus = pgEnum('task_status', ['open', 'closed']);

/* -------------------------------------------------------------- identities */

export const users = pgTable(
  'users',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    email: text('email').notNull(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    displayName: text('display_name'),
    avatarUrl: text('avatar_url'),
    role: userRole('role').notNull().default('user'),
    preferredLanguage: language('preferred_language').notNull().default('hr'),
    emailVerifiedAt: timestamptz('email_verified_at'),
    lastLoginAt: timestamptz('last_login_at'),
    disabledAt: timestamptz('disabled_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)],
);

/** Password login for a user. A user has at most one; Google-only users have none. */
export const localCredentials = pgTable('local_credentials', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  passwordHash: text('password_hash').notNull(),
  passwordChangedAt: timestamptz('password_changed_at').notNull().defaultNow(),
  createdAt: createdAt(),
});

/** External login identities (Google). One user can have several; each identity belongs to one user. */
export const oauthAccounts = pgTable(
  'oauth_accounts',
  {
    provider: oauthProvider('provider').notNull(),
    /** The provider's stable user id (OIDC `sub`), never the email. */
    providerUserId: text('provider_user_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamptz('last_used_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerUserId] }),
    index('oauth_accounts_user_idx').on(t.userId),
  ],
);

/** Single-use tokens sent by email. Only a SHA-256 hash of the token is stored. */
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: authTokenPurpose('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('auth_tokens_user_idx').on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    sid: text('sid').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    data: jsonb('data').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/** UI state that v2 kept in the sessions table; now per user, shared across devices. */
export const userPreferences = pgTable('user_preferences', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: theme('theme').notNull().default('auto'),
  lastRoute: text('last_route'),
  lastDocumentId: integer('last_document_id').references(() => documents.id, {
    onDelete: 'set null',
  }),
  editorState: jsonb('editor_state'),
  updatedAt: updatedAt(),
});

/* --------------------------------------------------------------- documents */

export const documentTypes = pgTable('document_types', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  name: text('name').notNull().unique(),
  description: text('description'),
});

export const documents = pgTable(
  'documents',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    typeId: integer('type_id')
      .notNull()
      .references(() => documentTypes.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    abstract: text('abstract'),
    latexContent: text('latex_content').notNull().default(''),
    status: documentStatus('status').notNull().default('draft'),
    language: language('language').notNull().default('hr'),
    grade: smallint('grade'),
    /** Public link /d/<token> to the latest PDF; null while sharing is off. */
    shareToken: text('share_token'),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('documents_created_by_idx').on(t.createdBy),
    uniqueIndex('documents_share_token_idx').on(t.shareToken),
    check('documents_grade_range', sql`${t.grade} IS NULL OR ${t.grade} BETWEEN 1 AND 100`),
  ],
);

export const documentMembers = pgTable(
  'document_members',
  {
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: documentMemberRole('role').notNull().default('viewer'),
    addedBy: integer('added_by').references(() => users.id, { onDelete: 'set null' }),
    addedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.userId] }),
    index('document_members_user_idx').on(t.userId),
  ],
);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    latexSnapshot: text('latex_snapshot').notNull(),
    /** Optional note, e.g. "Predano na pregled". */
    label: text('label'),
    pdfStorageKey: text('pdf_storage_key'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('document_versions_number_idx').on(t.documentId, t.versionNumber)],
);

export const documentStatusHistory = pgTable(
  'document_status_history',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    status: documentStatus('status').notNull(),
    changedBy: integer('changed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    changedAt: timestamptz('changed_at').notNull().defaultNow(),
  },
  (t) => [index('document_status_history_document_idx').on(t.documentId)],
);

export const files = pgTable(
  'files',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Random name on disk under STORAGE_DIR; never derived from user input. */
    storageKey: text('storage_key').notNull().unique(),
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').notNull(),
    kind: fileKind('kind').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: createdAt(),
  },
  // LaTeX refers to files by name (\includegraphics{slika.png}), so names are unique per document.
  (t) => [uniqueIndex('files_document_name_idx').on(t.documentId, t.originalName)],
);

/** Incremental Yjs updates; periodically compacted into a single update per document. */
export const documentYjsUpdates = pgTable(
  'document_yjs_updates',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    update: bytea('update').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('document_yjs_updates_document_idx').on(t.documentId, t.id)],
);

/* ------------------------------------------------------ tasks & messaging */

export const tasks = pgTable(
  'tasks',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assignedTo: integer('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    documentId: integer('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    status: taskStatus('status').notNull().default('open'),
    startsAt: timestamptz('starts_at').notNull(),
    dueAt: timestamptz('due_at'),
    closedAt: timestamptz('closed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('tasks_assigned_to_idx').on(t.assignedTo),
    index('tasks_created_by_idx').on(t.createdBy),
    index('tasks_document_idx').on(t.documentId),
    check('tasks_due_after_start', sql`${t.dueAt} is null or ${t.dueAt} >= ${t.startsAt}`),
  ],
);

export const commentState = pgEnum('comment_state', ['open', 'resolved', 'accepted', 'rejected']);

/**
 * Comments on the text of a document (or one of its project files). A thread starts with a
 * comment anchored to a range of the text; replies point at it with `parentId`. Anchors are
 * Yjs relative positions (base64), so they move with the text as people edit around them. A
 * comment with `suggestion` proposes replacing the quoted text with it.
 */
export const documentComments = pgTable(
  'document_comments',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    documentId: integer('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    /** Project file the comment is on; null for the main text. */
    fileId: integer('file_id').references(() => files.id, { onDelete: 'cascade' }),
    parentId: integer('parent_id').references((): AnyPgColumn => documentComments.id, {
      onDelete: 'cascade',
    }),
    authorId: integer('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    anchorStart: text('anchor_start'),
    anchorEnd: text('anchor_end'),
    /** The text the comment was made on, as it was then. */
    quote: text('quote'),
    suggestion: text('suggestion'),
    state: commentState('state').notNull().default('open'),
    resolvedBy: integer('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamptz('resolved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('document_comments_document_idx').on(t.documentId),
    index('document_comments_parent_idx').on(t.parentId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    senderId: integer('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientId: integer('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    sentAt: timestamptz('sent_at').notNull().defaultNow(),
    readAt: timestamptz('read_at'),
    /** Set when the sender deletes the message; the body is then emptied. */
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    index('messages_sender_idx').on(t.senderId, t.recipientId, t.id),
    index('messages_recipient_idx').on(t.recipientId, t.senderId, t.id),
  ],
);

/** "Clear conversation" is per user: messages up to `clearedUpTo` are hidden from `userId` only. */
export const conversationClears = pgTable(
  'conversation_clears',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    partnerId: integer('partner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clearedUpTo: bigint('cleared_up_to', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.partnerId] })],
);

/* ------------------------------------------------------------ bookkeeping */

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: integer('entity_id'),
    metadata: jsonb('metadata'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_entity_idx').on(t.entityType, t.entityId),
    index('audit_log_user_idx').on(t.userId),
  ],
);

/** Daily compile counter for anonymous playground visitors. */
export const playgroundQuota = pgTable(
  'playground_quota',
  {
    clientKey: text('client_key').notNull(),
    day: date('day').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.clientKey, t.day] })],
);

/**
 * The latest compile of each document. `pdfStorageKey` always points at the last *successful*
 * PDF, so a failed compile does not take the previous PDF away.
 */
export const documentRenders = pgTable('document_renders', {
  documentId: integer('document_id')
    .primaryKey()
    .references(() => documents.id, { onDelete: 'cascade' }),
  state: renderState('state').notNull(),
  engine: texEngine('engine').notNull().default('pdflatex'),
  requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
  requestedAt: timestamptz('requested_at').notNull().defaultNow(),
  startedAt: timestamptz('started_at'),
  finishedAt: timestamptz('finished_at'),
  durationMs: integer('duration_ms'),
  error: text('error'),
  /** Parsed errors and warnings (Diagnostic[]). */
  diagnostics: jsonb('diagnostics').notNull().default([]),
  /** Tail of the TeX log, for the "full log" view. */
  log: text('log'),
  pdfStorageKey: text('pdf_storage_key'),
  /** Hash of engine + text + files the stored PDF was built from. */
  pdfSourceHash: text('pdf_source_hash'),
  pdfRenderedAt: timestamptz('pdf_rendered_at'),
  /** SyncTeX data (.synctex.gz) of the stored PDF: PDF positions ↔ source lines. */
  synctexStorageKey: text('synctex_storage_key'),
});
