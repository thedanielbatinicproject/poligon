import path from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import * as schema from '../db/schema.js';
import { checkUpload } from '../modules/files/file-rules.js';
import type { FileStorage } from '../storage/storage.js';
import type { V2Source } from './source.js';
import { zonedToUtc } from './time.js';

export type MigrationOptions = {
  db: Database;
  storage: FileStorage;
  source: V2Source;
  /** IANA zone the v2 MySQL server wrote its DATETIME values in. */
  timeZone: string;
  /** Do everything, then roll the database back and delete the copied files. */
  dryRun?: boolean;
  log?: (line: string) => void;
};

export type MigrationReport = {
  counts: Record<string, number>;
  /** Things that needed a decision; worth reading before switching over. */
  notes: string[];
  dryRun: boolean;
};

class Rollback extends Error {}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number => Number(v);
const optNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Insert in batches; Postgres allows at most 65535 parameters per statement. */
async function insertAll<T extends Record<string, unknown>>(
  tx: Database,
  table: Parameters<Database['insert']>[0],
  rows: T[],
  batch = 500,
): Promise<void> {
  for (let i = 0; i < rows.length; i += batch) {
    await tx.insert(table).values(rows.slice(i, i + batch) as never);
  }
}

/** v2 audit actions in v3 naming (entity.action). */
export function auditAction(entityType: string, actionType: string): string {
  const action = actionType === 'edit' ? 'update' : actionType;
  return `${entityType}.${action}`;
}

/** Version numbers must be unique per document; v2 did not enforce it. */
export function renumberVersions<
  T extends { documentId: number; versionNumber: number; id: number },
>(rows: T[]): { rows: T[]; changed: number } {
  const sorted = [...rows].sort(
    (a, b) => a.documentId - b.documentId || a.versionNumber - b.versionNumber || a.id - b.id,
  );
  const used = new Map<number, Set<number>>();
  let changed = 0;
  const out = sorted.map((r) => {
    const set = used.get(r.documentId) ?? new Set<number>();
    used.set(r.documentId, set);
    let n = r.versionNumber >= 1 ? r.versionNumber : 1;
    while (set.has(n)) n += 1;
    set.add(n);
    if (n !== r.versionNumber) changed += 1;
    return { ...r, versionNumber: n };
  });
  return { rows: out, changed };
}

/** Undo UTF-8 text that was decoded as Latin-1; anything else comes back unchanged. */
export function repairMojibake(text: string): string {
  if (
    !/[\u00c2-\u00f4][\u0080-\u00bf]/.test(text) ||
    [...text].some((c) => c.charCodeAt(0) > 0xff)
  ) {
    return text;
  }
  const decoded = Buffer.from(text, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? text : decoded;
}

/** A name that is not yet taken in the document: "slika.png", "slika-2.png", … */
export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = name.slice(0, dot);
  const ext = name.slice(dot);
  for (let i = 2; ; i++) {
    const candidate = `${stem}-${i}${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Point LaTeX references at a renamed file: {old.png} and {old} (without extension) become
 * the new name. Only whole brace arguments are replaced.
 */
export function rewriteFileReferences(
  text: string,
  from: string,
  to: string,
): { text: string; count: number } {
  const stem = (n: string) => (n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : n);
  let count = 0;
  const replace = (input: string, a: string, b: string) =>
    input.split(`{${a}}`).reduce((acc, part, i) => {
      if (i === 0) return part;
      count += 1;
      return `${acc}{${b}}${part}`;
    }, '');
  let out = replace(text, from, to);
  if (stem(from) !== stem(to)) out = replace(out, stem(from), stem(to));
  return { text: out, count };
}

/**
 * Copy all of v2 into an empty v3 database, in one transaction: users and passwords, document
 * types, documents (with the live editor text where it is newer), members, versions (with their
 * PDFs), status history, files, tasks, messages and the audit log. Sessions, API keys and
 * playground counters are not carried over.
 */
export async function migrateV2(opts: MigrationOptions): Promise<MigrationReport> {
  const { db, storage, source, timeZone } = opts;
  const log = opts.log ?? (() => {});
  const notes: string[] = [];
  const counts: Record<string, number> = {};
  const copiedKeys: string[] = [];
  const at = (v: unknown) => zonedToUtc(v as string | null, timeZone);
  const atOr = (v: unknown, fallback: Date) => at(v) ?? fallback;
  const now = new Date();

  const [{ n: existing }] = (await db.execute(sql`select count(*)::int as n from users`)).rows as [
    { n: number },
  ];
  if (existing > 0)
    throw new Error(
      'Ciljna baza nije prazna (tablica users ima retke). Migracija ide samo u praznu bazu.',
    );

  const v2 = {
    users: await source.rows('users'),
    localUsers: await source.rows('local_users'),
    types: await source.rows('document_types'),
    documents: await source.rows('documents'),
    editors: await source.rows('document_editors'),
    versions: await source.rows('document_versions'),
    workflow: await source.rows('workflow_history'),
    files: await source.rows('file_uploads'),
    tasks: await source.rows('tasks'),
    messages: await source.rows('messages'),
    audit: await source.rows('audit_log'),
  };
  log(
    `Pročitano iz v2: ${Object.entries(v2)
      .map(([k, v]) => `${k} ${v.length}`)
      .join(', ')}`,
  );

  const userIds = new Set(v2.users.map((u) => num(u.user_id)));
  const docIds = new Set(v2.documents.map((d) => num(d.document_id)));

  // --- files on disk first (outside the transaction), so a failure can clean them up
  const fileRows: (typeof schema.files.$inferInsert)[] = [];
  const renames: { documentId: number; from: string; to: string }[] = [];
  const takenByDoc = new Map<number, Set<string>>();
  for (const f of v2.files) {
    const documentId = num(f.document_id);
    if (!docIds.has(documentId)) continue;
    const original = str(f.file_name);
    // v2 stored UTF-8 names read as Latin-1 ("teÅ¾iÅ¡te" for "težište"); the disk has the same.
    const repairedName = repairMojibake(original);
    const rel = path.join(str(f.file_path), original);
    const data = await source.readFile(rel);
    if (!data) {
      notes.push(`Datoteka nedostaje na disku, preskočena: dokument ${documentId}, ${rel}`);
      continue;
    }
    let checked;
    try {
      checked = await checkUpload(repairedName, data);
    } catch (err) {
      notes.push(
        `Datoteka odbijena (${(err as Error).message}): dokument ${documentId}, ${original}`,
      );
      continue;
    }
    const taken = takenByDoc.get(documentId) ?? new Set<string>();
    takenByDoc.set(documentId, taken);
    const name = uniqueName(checked.name, taken);
    taken.add(name);
    if (name !== original) renames.push({ documentId, from: original, to: name });
    if (repairedName !== original && repairedName !== name) {
      renames.push({ documentId, from: repairedName, to: name });
    }
    const key = await storage.save(data, checked.extension);
    copiedKeys.push(key);
    fileRows.push({
      id: num(f.file_id),
      documentId,
      uploadedBy: userIds.has(num(f.uploaded_by))
        ? num(f.uploaded_by)
        : num(v2.documents.find((d) => num(d.document_id) === documentId)!.created_by),
      storageKey: key,
      originalName: name,
      mimeType: checked.mimeType,
      kind: checked.kind,
      sizeBytes: data.length,
      createdAt: atOr(f.uploaded_at, now),
    });
  }

  const versionPdf = new Map<number, string>();
  for (const v of v2.versions) {
    const p = str(v.compiled_pdf_path);
    if (!p) continue;
    const data = await source.readFile(p.replace(/^\/+/, ''));
    if (!data || data.subarray(0, 5).toString('latin1') !== '%PDF-') {
      notes.push(
        `PDF verzije ${num(v.version_id)} nije pronađen ili nije PDF (${p}); verzija ostaje bez PDF-a`,
      );
      continue;
    }
    const key = await storage.save(data, '.pdf');
    copiedKeys.push(key);
    versionPdf.set(num(v.version_id), key);
  }

  try {
    await db.transaction(async (tx) => {
      // --- users
      const passwords = new Map(v2.localUsers.map((l) => [num(l.user_id), str(l.password_hash)]));
      await insertAll(
        tx,
        schema.users,
        v2.users.map((u) => ({
          id: num(u.user_id),
          email: str(u.email).trim(),
          firstName: str(u.first_name).trim() || '-',
          lastName: str(u.last_name).trim() || '-',
          displayName: str(u.display_name).trim() || null,
          role: str(u.role) as (typeof schema.userRole.enumValues)[number],
          preferredLanguage: (str(u.preferred_language) || 'hr') as 'hr' | 'en',
          // v2 accounts came from the university login or an admin; their email is trusted.
          emailVerifiedAt: atOr(u.created_at, now),
          createdAt: atOr(u.created_at, now),
          updatedAt: atOr(u.updated_at, now),
        })),
      );
      counts.users = v2.users.length;

      const creds = [...passwords].filter(([id, hash]) => {
        if (!userIds.has(id)) return false;
        if (!/^\$2[aby]\$\d{2}\$/.test(hash)) {
          notes.push(
            `Korisnik ${id}: lozinka nije bcrypt; mora postaviti novu ("Zaboravljena lozinka")`,
          );
          return false;
        }
        return true;
      });
      // bcrypt in Node reads $2y$ (PHP) hashes as $2b$; same algorithm.
      await insertAll(
        tx,
        schema.localCredentials,
        creds.map(([userId, hash]) => ({ userId, passwordHash: hash.replace(/^\$2y\$/, '$2b$') })),
      );
      counts.local_credentials = creds.length;

      // --- document types
      await insertAll(
        tx,
        schema.documentTypes,
        v2.types.map((t) => ({
          id: num(t.type_id),
          name: str(t.type_name),
          description: str(t.description) || null,
        })),
      );
      counts.document_types = v2.types.length;

      // --- documents (text: the live editor's when the v2 socket server has a newer one)
      let liveUsed = 0;
      const docRows = [];
      const textById = new Map<number, string>();
      for (const d of v2.documents) {
        const id = num(d.document_id);
        let text = str(d.latex_content);
        const live = await source.liveText(id);
        if (live !== null && live.length > 0 && live !== text) {
          text = live;
          liveUsed += 1;
        }
        textById.set(id, text);
        let grade = optNum(d.grade);
        if (grade !== null && (grade < 1 || grade > 100)) {
          notes.push(`Dokument ${id}: ocjena ${grade} je izvan 1–100, uklonjena`);
          grade = null;
        }
        docRows.push({
          id,
          typeId: num(d.type_id),
          title: str(d.title),
          abstract: str(d.abstract) || null,
          latexContent: text,
          status: str(d.status) as (typeof schema.documentStatus.enumValues)[number],
          language: (str(d.language) || 'hr') as 'hr' | 'en',
          grade,
          createdBy: num(d.created_by),
          createdAt: atOr(d.created_at, now),
          updatedAt: atOr(d.updated_at, now),
        });
      }
      for (const r of renames) {
        const text = textById.get(r.documentId);
        if (text === undefined) continue;
        const rewritten = rewriteFileReferences(text, r.from, r.to);
        textById.set(r.documentId, rewritten.text);
        notes.push(
          `Dokument ${r.documentId}: datoteka "${r.from}" preimenovana u "${r.to}"` +
            (rewritten.count
              ? ` (${rewritten.count} referenci u tekstu ažurirano)`
              : ' (u tekstu nema referenci)'),
        );
      }
      for (const row of docRows) row.latexContent = textById.get(row.id) ?? row.latexContent;
      await insertAll(tx, schema.documents, docRows, 200);
      counts.documents = docRows.length;
      if (liveUsed)
        notes.push(
          `${liveUsed} dokumenata preuzelo noviji tekst iz v2 editora (LevelDB) umjesto iz MySQL-a`,
        );

      // --- members: every document needs an owner; v2 sometimes had none
      const members = v2.editors.filter(
        (e) => docIds.has(num(e.document_id)) && userIds.has(num(e.user_id)),
      );
      const hasOwner = new Set(
        members.filter((m) => str(m.role) === 'owner').map((m) => num(m.document_id)),
      );
      const memberRows = members.map((m) => ({
        documentId: num(m.document_id),
        userId: num(m.user_id),
        role: str(m.role) as (typeof schema.documentMemberRole.enumValues)[number],
        addedBy: userIds.has(num(m.added_by)) ? num(m.added_by) : null,
        addedAt: atOr(m.added_at, now),
      }));
      for (const d of docRows) {
        if (hasOwner.has(d.id)) continue;
        const existingRow = memberRows.find(
          (m) => m.documentId === d.id && m.userId === d.createdBy,
        );
        if (existingRow) existingRow.role = 'owner';
        else
          memberRows.push({
            documentId: d.id,
            userId: d.createdBy,
            role: 'owner',
            addedBy: d.createdBy,
            addedAt: d.createdAt,
          });
        notes.push(
          `Dokument ${d.id}: nije imao vlasnika; postavljen autor (korisnik ${d.createdBy})`,
        );
      }
      await insertAll(tx, schema.documentMembers, memberRows);
      counts.document_members = memberRows.length;

      // --- versions
      const { rows: versions, changed } = renumberVersions(
        v2.versions
          .filter((v) => docIds.has(num(v.document_id)))
          .map((v) => ({
            id: num(v.version_id),
            documentId: num(v.document_id),
            versionNumber: num(v.version_number),
            createdBy: num(v.edited_by),
            latexSnapshot: str(v.latex_snapshot),
            pdfStorageKey: versionPdf.get(num(v.version_id)) ?? null,
            createdAt: atOr(v.edited_at, now),
          })),
      );
      if (changed) notes.push(`${changed} verzija dobilo novi broj (v2 je imao duplikate)`);
      await insertAll(tx, schema.documentVersions, versions, 100);
      counts.document_versions = versions.length;

      // --- status history (a document without any gets its current status)
      const history = v2.workflow
        .filter((w) => docIds.has(num(w.document_id)))
        .map((w) => ({
          id: num(w.workflow_id),
          documentId: num(w.document_id),
          status: str(w.status) as (typeof schema.documentStatus.enumValues)[number],
          changedBy: num(w.changed_by),
          changedAt: atOr(w.changed_at, now),
        }));
      const withHistory = new Set(history.map((h) => h.documentId));
      const extra = docRows
        .filter((d) => !withHistory.has(d.id))
        .map((d) => ({
          documentId: d.id,
          status: d.status,
          changedBy: d.createdBy,
          changedAt: d.createdAt,
        }));
      await insertAll(tx, schema.documentStatusHistory, history);
      if (extra.length) await insertAll(tx, schema.documentStatusHistory, extra);
      counts.document_status_history = history.length + extra.length;

      // --- files
      await insertAll(tx, schema.files, fileRows);
      counts.files = fileRows.length;

      // --- tasks
      const taskRows = v2.tasks
        .filter((t) => t.document_id === null || docIds.has(num(t.document_id)))
        .map((t) => {
          const startsAt = atOr(t.task_from, atOr(t.created_at, now));
          let dueAt = at(t.task_due);
          if (dueAt && dueAt < startsAt) {
            notes.push(
              `Zadatak ${num(t.task_id)}: rok je bio prije početka; rok postavljen na početak`,
            );
            dueAt = startsAt;
          }
          const status = str(t.task_status) === 'closed' ? 'closed' : 'open';
          const assigned = optNum(t.assigned_to);
          return {
            id: num(t.task_id),
            createdBy: num(t.created_by),
            assignedTo: assigned !== null && userIds.has(assigned) ? assigned : null,
            documentId: optNum(t.document_id),
            title: str(t.task_title).trim() || '(bez naslova)',
            description: str(t.task_description) || null,
            status: status as 'open' | 'closed',
            startsAt,
            dueAt,
            closedAt: status === 'closed' ? atOr(t.updated_at, now) : null,
            createdAt: atOr(t.created_at, now),
            updatedAt: atOr(t.updated_at, now),
          };
        });
      await insertAll(tx, schema.tasks, taskRows);
      counts.tasks = taskRows.length;

      // --- messages (v2 had no read receipts: everything old counts as read)
      const messageRows = v2.messages
        .filter((m) => userIds.has(num(m.sender_id)) && userIds.has(num(m.receiver_id)))
        .map((m) => {
          const sentAt = atOr(m.sent_at, now);
          return {
            id: num(m.message_id),
            senderId: num(m.sender_id),
            recipientId: num(m.receiver_id),
            body: str(m.message_content),
            sentAt,
            readAt: sentAt,
          };
        });
      await insertAll(tx, schema.messages, messageRows);
      counts.messages = messageRows.length;

      // --- audit log
      const auditRows = v2.audit.map((a) => ({
        id: num(a.audit_id),
        userId: userIds.has(num(a.user_id)) ? num(a.user_id) : null,
        action: auditAction(str(a.entity_type), str(a.action_type)),
        entityType: str(a.entity_type),
        entityId: optNum(a.entity_id),
        metadata: { source: 'v2' },
        createdAt: atOr(a.action_timestamp, now),
      }));
      await insertAll(tx, schema.auditLog, auditRows);
      counts.audit_log = auditRows.length;

      // --- identity sequences continue after the copied ids
      for (const table of [
        'users',
        'document_types',
        'documents',
        'document_versions',
        'document_status_history',
        'files',
        'tasks',
        'messages',
        'audit_log',
      ]) {
        await tx.execute(
          sql.raw(
            `select setval(pg_get_serial_sequence('${table}', 'id'), coalesce((select max(id) from ${table}), 0) + 1, false)`,
          ),
        );
      }

      await tx.insert(schema.auditLog).values({
        action: 'system.migrate_v2',
        entityType: 'system',
        metadata: { counts, notes: notes.length },
      });

      if (opts.dryRun) throw new Rollback();
    });
  } catch (err) {
    // Nothing was committed: the copied files must go too.
    for (const key of copiedKeys) await storage.remove(key).catch(() => {});
    if (!(err instanceof Rollback)) throw err;
  }
  return { counts, notes, dryRun: !!opts.dryRun };
}
