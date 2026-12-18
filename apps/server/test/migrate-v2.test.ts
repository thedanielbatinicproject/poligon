import bcrypt from 'bcrypt';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { resolveUnder } from '../src/migrate-v2/paths.js';
import {
  auditAction,
  migrateV2,
  renumberVersions,
  repairMojibake,
  rewriteFileReferences,
  uniqueName,
} from '../src/migrate-v2/run.js';
import type { V2Row, V2Source, V2Table } from '../src/migrate-v2/source.js';
import { zonedToUtc } from '../src/migrate-v2/time.js';
import { eq } from 'drizzle-orm';
import { documents as documentsTable, messages } from '../src/db/schema.js';
import { setupTestApp } from './helpers.js';

const t = setupTestApp();

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

describe('v2 migration helpers', () => {
  it('reads v2 wall-clock times in the server zone, daylight saving included', () => {
    expect(zonedToUtc('2025-01-15 12:00:00', 'Europe/Zagreb')?.toISOString()).toBe(
      '2025-01-15T11:00:00.000Z',
    );
    expect(zonedToUtc('2025-07-15 12:00:00', 'Europe/Zagreb')?.toISOString()).toBe(
      '2025-07-15T10:00:00.000Z',
    );
    // Right after the spring-forward and fall-back changes.
    expect(zonedToUtc('2025-03-30 03:30:00', 'Europe/Zagreb')?.toISOString()).toBe(
      '2025-03-30T01:30:00.000Z',
    );
    expect(zonedToUtc('2025-10-26 04:00:00', 'Europe/Zagreb')?.toISOString()).toBe(
      '2025-10-26T03:00:00.000Z',
    );
    expect(zonedToUtc('2025-01-15 12:00:00', 'UTC')?.toISOString()).toBe(
      '2025-01-15T12:00:00.000Z',
    );
    expect(zonedToUtc('0000-00-00 00:00:00', 'UTC')).toBeNull();
    expect(zonedToUtc(null, 'UTC')).toBeNull();
    expect(() => zonedToUtc('jučer', 'UTC')).toThrow();
  });

  it('names audit actions the v3 way', () => {
    expect(auditAction('document', 'edit')).toBe('document.update');
    expect(auditAction('file', 'upload')).toBe('file.upload');
  });

  it('renumbers duplicate version numbers per document', () => {
    const { rows, changed } = renumberVersions([
      { id: 1, documentId: 1, versionNumber: 1 },
      { id: 2, documentId: 1, versionNumber: 1 },
      { id: 3, documentId: 2, versionNumber: 1 },
      { id: 4, documentId: 1, versionNumber: 0 },
    ]);
    expect(changed).toBe(3);
    const doc1 = rows.filter((r) => r.documentId === 1).map((r) => r.versionNumber);
    expect(new Set(doc1).size).toBe(3);
    expect(rows.find((r) => r.id === 3)?.versionNumber).toBe(1);
  });

  it('repairs names v2 stored as mojibake', () => {
    expect(repairMojibake('model_teÅ¾iÅ¡te.png')).toBe('model_težište.png');
    expect(repairMojibake('model_težište.png')).toBe('model_težište.png');
    expect(repairMojibake('café.png')).toBe('café.png');
    expect(repairMojibake('slika.png')).toBe('slika.png');
  });

  it('finds a free file name', () => {
    expect(uniqueName('slika.png', new Set())).toBe('slika.png');
    expect(uniqueName('slika.png', new Set(['slika.png', 'slika-2.png']))).toBe('slika-3.png');
  });

  it('rewrites whole brace arguments only', () => {
    const r = rewriteFileReferences(
      '\\includegraphics{a b.png} \\includegraphics{a b} {a b.pngx}',
      'a b.png',
      'a-b.png',
    );
    expect(r.text).toBe('\\includegraphics{a-b.png} \\includegraphics{a-b} {a b.pngx}');
    expect(r.count).toBe(2);
  });

  it('keeps file paths inside the v2 directory', () => {
    expect(resolveUnder('/srv/v2', 'uploads/1/a.png')).toBe('/srv/v2/uploads/1/a.png');
    expect(resolveUnder('/srv/v2', '/uploads/1/a.png')).toBe('/srv/v2/uploads/1/a.png');
    expect(resolveUnder('/srv/v2', '../etc/passwd')).toBeNull();
    expect(resolveUnder('/srv/v2', 'uploads/../../etc/passwd')).toBeNull();
  });
});

/* A small v2 installation, with the quirks the migration has to handle. */
function fakeV2(): { source: V2Source; files: Record<string, Buffer> } {
  const hash = bcrypt.hashSync('stara lozinka 1', 4).replace(/^\$2b\$/, '$2y$');
  const tables: Record<V2Table, V2Row[]> = {
    users: [
      {
        user_id: 1,
        email: 'mentor@v2.hr',
        first_name: 'Ana',
        last_name: 'Mentor',
        display_name: null,
        role: 'mentor',
        preferred_language: 'hr',
        created_at: '2024-10-01 09:00:00',
        updated_at: '2024-10-01 09:00:00',
      },
      {
        user_id: 2,
        email: 'student@v2.hr',
        first_name: 'Ivo',
        last_name: 'Student',
        display_name: 'Ivo',
        role: 'student',
        preferred_language: 'en',
        created_at: '2024-10-02 09:00:00',
        updated_at: '2024-10-02 09:00:00',
      },
      {
        user_id: 5,
        email: 'sso@v2.hr',
        first_name: 'Sso',
        last_name: 'Korisnik',
        display_name: null,
        role: 'user',
        preferred_language: 'hr',
        created_at: '2024-10-03 09:00:00',
        updated_at: '2024-10-03 09:00:00',
      },
    ],
    local_users: [
      { user_id: 1, password_hash: hash },
      { user_id: 2, password_hash: hash },
      { user_id: 5, password_hash: 'plaintext?' },
    ],
    document_types: [{ type_id: 3, type_name: 'Završni rad', description: null }],
    documents: [
      {
        document_id: 10,
        type_id: 3,
        title: 'Rad',
        abstract: 'Sažetak',
        latex_content: 'stari tekst \\includegraphics{slika.png}',
        status: 'submitted',
        language: 'hr',
        grade: null,
        created_by: 1,
        created_at: '2025-01-10 10:00:00',
        updated_at: '2025-01-11 10:00:00',
      },
      {
        document_id: 11,
        type_id: 3,
        title: 'Bez vlasnika',
        abstract: null,
        latex_content: 'x',
        status: 'draft',
        language: 'en',
        grade: 150,
        created_by: 2,
        created_at: '2025-01-12 10:00:00',
        updated_at: '2025-01-12 10:00:00',
      },
    ],
    document_editors: [
      { document_id: 10, user_id: 1, role: 'owner', added_by: 1, added_at: '2025-01-10 10:00:00' },
      { document_id: 10, user_id: 2, role: 'editor', added_by: 1, added_at: '2025-01-10 10:05:00' },
    ],
    document_versions: [
      {
        version_id: 1,
        document_id: 10,
        version_number: 1,
        edited_by: 1,
        latex_snapshot: 'v1',
        compiled_pdf_path: 'pdfs/v1.pdf',
        edited_at: '2025-01-10 11:00:00',
      },
      {
        version_id: 2,
        document_id: 10,
        version_number: 1,
        edited_by: 1,
        latex_snapshot: 'v2',
        compiled_pdf_path: 'pdfs/missing.pdf',
        edited_at: '2025-01-10 12:00:00',
      },
    ],
    workflow_history: [
      {
        workflow_id: 7,
        document_id: 10,
        status: 'submitted',
        changed_by: 2,
        changed_at: '2025-01-11 10:00:00',
      },
    ],
    file_uploads: [
      {
        file_id: 20,
        document_id: 10,
        uploaded_by: 2,
        file_name: 'slika.png',
        file_path: '/uploads/10',
        uploaded_at: '2025-01-10 10:30:00',
      },
      {
        file_id: 21,
        document_id: 10,
        uploaded_by: 2,
        file_name: 'nema.png',
        file_path: '/uploads/10',
        uploaded_at: '2025-01-10 10:31:00',
      },
    ],
    tasks: [
      {
        task_id: 30,
        created_by: 1,
        assigned_to: 2,
        document_id: 10,
        task_title: 'Uvod',
        task_description: null,
        task_status: 'open',
        task_from: '2025-02-01 08:00:00',
        task_due: '2025-01-01 08:00:00',
        created_at: '2025-01-20 08:00:00',
        updated_at: '2025-01-20 08:00:00',
      },
    ],
    messages: [
      {
        message_id: 40,
        sender_id: 1,
        receiver_id: 2,
        message_content: 'Bok',
        sent_at: '2025-01-15 12:00:00',
      },
    ],
    audit_log: [
      {
        audit_id: 50,
        user_id: 1,
        action_type: 'edit',
        entity_type: 'document',
        entity_id: 10,
        action_timestamp: '2025-01-15 12:00:00',
      },
    ],
  };
  const files: Record<string, Buffer> = {
    'uploads/10/slika.png': PNG,
    'pdfs/v1.pdf': PDF,
  };
  return {
    files,
    source: {
      rows: async (table) => tables[table],
      readFile: async (p) => files[p.replace(/^\/+/, '')] ?? null,
      liveText: async (id) => (id === 10 ? 'živi tekst \\includegraphics{slika.png}' : null),
    },
  };
}

describe('migrateV2', () => {
  it('copies a v2 installation into an empty database', async () => {
    const { source } = fakeV2();
    const report = await migrateV2({
      db: t.db,
      storage: t.storage,
      source,
      timeZone: 'Europe/Zagreb',
    });

    expect(report.counts).toMatchObject({
      users: 3,
      local_credentials: 2,
      documents: 2,
      document_members: 3,
      document_versions: 2,
      files: 1,
      tasks: 1,
      messages: 1,
      audit_log: 1,
    });
    const notes = report.notes.join('\n');
    expect(notes).toContain('nije bcrypt');
    expect(notes).toContain('nema.png');
    expect(notes).toContain('missing.pdf');
    expect(notes).toContain('ocjena 150');
    expect(notes).toContain('Dokument 11: nije imao vlasnika');

    // An old password still works ($2y$ read as $2b$), and the session sees migrated data.
    const agent = t.agent();
    await agent
      .post('/api/auth/login')
      .send({ email: 'student@v2.hr', password: 'stara lozinka 1' })
      .expect(200);
    const doc = await agent.get('/api/documents/10').expect(200);
    expect(doc.body.document.latexContent).toBe('živi tekst \\includegraphics{slika.png}');
    const files = await agent.get('/api/documents/10/files').expect(200);
    expect(files.body.items.map((f: { name: string }) => f.name)).toEqual(['slika.png']);
    await agent.get(files.body.items[0].url).expect(200);

    const versions = await t.db.execute(
      sql`select version_number, pdf_storage_key from document_versions order by id`,
    );
    expect(versions.rows.map((r) => r.version_number)).toEqual([1, 2]);
    expect(versions.rows[0]?.pdf_storage_key).toMatch(/\.pdf$/);
    const stored = await t.db.execute(sql`select storage_key from files`);
    expect(stored.rows[0]?.storage_key).toMatch(/\.png$/);
    expect(versions.rows[1]?.pdf_storage_key).toBeNull();

    const task = await t.db.execute(sql`select starts_at, due_at from tasks`);
    expect(task.rows[0]?.due_at).toEqual(task.rows[0]?.starts_at);
    const [msg] = await t.db.select().from(messages);
    expect(msg?.sentAt.toISOString()).toBe('2025-01-15T11:00:00.000Z');

    // New rows continue after the copied ids.
    const [{ id }] = (
      await t.db.execute(sql`insert into document_types (name) values ('Novi') returning id`)
    ).rows as [{ id: number }];
    expect(id).toBe(4);

    await expect(
      migrateV2({ db: t.db, storage: t.storage, source, timeZone: 'UTC' }),
    ).rejects.toThrow(/nije prazna/);
  });

  it('a dry run leaves no rows and no files behind', async () => {
    const { source } = fakeV2();
    const report = await migrateV2({
      db: t.db,
      storage: t.storage,
      source,
      timeZone: 'UTC',
      dryRun: true,
    });
    expect(report.dryRun).toBe(true);
    expect(report.counts.users).toBe(3);
    const users = await t.db.execute(sql`select count(*)::int as n from users`);
    expect(users.rows[0]?.n).toBe(0);
    const { readdirSync } = await import('node:fs');
    const leftovers = readdirSync(t.storageDir, { recursive: true }).filter((e) =>
      String(e).includes('.'),
    );
    expect(leftovers).toEqual([]);
  });
});

describe('restoring the v2 editor text', () => {
  it('reads the "latex" text from LevelDB and replaces the document text, keeping the old as a version', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const Y = await import('yjs');
    const { LeveldbPersistence } = await import('y-leveldb');
    const { openLiveText } = await import('../src/migrate-v2/leveldb.js');
    const { restoreLiveText } = await import('../src/migrate-v2/live-text.js');

    const { source } = fakeV2();
    await migrateV2({
      db: t.db,
      storage: t.storage,
      source: { ...source, liveText: async () => null },
      timeZone: 'UTC',
    });

    const dir = mkdtempSync(join(tmpdir(), 'v2-yjs-'));
    const ldb = new LeveldbPersistence(dir);
    const doc10 = new Y.Doc();
    doc10.getText('latex').insert(0, 'tekst iz editora');
    await ldb.storeUpdate('10', Y.encodeStateAsUpdate(doc10));
    const doc11 = new Y.Doc();
    doc11.getText('codemirror').insert(0, 'x'); // same as the document: nothing to do
    await ldb.storeUpdate('11', Y.encodeStateAsUpdate(doc11));
    await ldb.destroy();

    const live = await openLiveText(dir);
    try {
      const preview = await restoreLiveText({ db: t.db, liveText: live.liveText, apply: false });
      expect(preview.map((d) => d.documentId)).toEqual([10]);
      const [before] = await t.db.select().from(documentsTable).where(eq(documentsTable.id, 10));
      expect(before?.latexContent).not.toBe('tekst iz editora');

      await restoreLiveText({ db: t.db, liveText: live.liveText, apply: true });
      const [after] = await t.db.select().from(documentsTable).where(eq(documentsTable.id, 10));
      expect(after?.latexContent).toBe('tekst iz editora');
      const saved = await t.db.execute(
        sql`select latex_snapshot, label from document_versions where document_id = 10 order by version_number desc limit 1`,
      );
      expect(saved.rows[0]?.latex_snapshot).toBe(before?.latexContent);
      expect(await restoreLiveText({ db: t.db, liveText: live.liveText, apply: false })).toEqual(
        [],
      );
    } finally {
      await live.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads a LevelDB that another process holds open, without touching it', async () => {
    const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const Y = await import('yjs');
    const { LeveldbPersistence } = await import('y-leveldb');
    const { openLiveText } = await import('../src/migrate-v2/leveldb.js');
    const dir = mkdtempSync(join(tmpdir(), 'v2-yjs-'));
    const holder = new LeveldbPersistence(dir);
    const doc = new Y.Doc();
    doc.getText('latex').insert(0, 'živi tekst');
    await holder.storeUpdate('7', Y.encodeStateAsUpdate(doc));
    const filesBefore = readdirSync(dir).sort();
    try {
      const live = await openLiveText(dir);
      try {
        expect(await live.liveText(7)).toBe('živi tekst');
      } finally {
        await live.close();
      }
      expect(readdirSync(dir).sort()).toEqual(filesBefore);
    } finally {
      await holder.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says clearly when the LevelDB directory is missing', async () => {
    const { openLiveText } = await import('../src/migrate-v2/leveldb.js');
    await expect(openLiveText('/nonexistent/yjs-data')).rejects.toThrow(/ne postoji/);
  });
});
