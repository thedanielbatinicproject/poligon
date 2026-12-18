import type { AuditEntry, DocumentStatus, MemberRole, UserRole } from '@poligon/shared';

type T = (hr: string, en: string) => string;
type Labels = {
  status: (s: DocumentStatus) => string;
  memberRole: (r: MemberRole) => string;
  userRole: (r: UserRole) => string;
};

/** What each action means, in words. Unknown actions fall back to their code. */
export function actionLabel(action: string, t: T): string {
  const labels: Record<string, string> = {
    'document.create': t('Dokument stvoren', 'Document created'),
    'document.update': t('Podaci dokumenta promijenjeni', 'Document details changed'),
    'document.status': t('Status promijenjen', 'Status changed'),
    'document.grade': t('Ocjena', 'Grade'),
    'document.delete': t('Dokument obrisan', 'Document deleted'),
    'document.share': t('Javni link uključen', 'Public link turned on'),
    'document.unshare': t('Javni link isključen', 'Public link turned off'),
    'document.version': t('Spremljena verzija', 'Version saved'),
    'document.restore_version': t('Vraćena verzija', 'Version restored'),
    'document.member_add': t('Član dodan', 'Member added'),
    'document.member_remove': t('Član uklonjen', 'Member removed'),
    'document.member_role': t('Uloga člana promijenjena', 'Member role changed'),
    'document.upload': t('Datoteka učitana', 'File uploaded'),
    'file.upload': t('Datoteka učitana', 'File uploaded'),
    'file.replace': t('Datoteka zamijenjena', 'File replaced'),
    'file.delete': t('Datoteka obrisana', 'File deleted'),
    'file.create': t('Datoteka stvorena', 'File created'),
    'comment.accept': t('Prijedlog izmjene prihvaćen', 'Suggestion accepted'),
    'comment.reject': t('Prijedlog izmjene odbijen', 'Suggestion rejected'),
    'comment.delete': t('Komentar obrisan', 'Comment deleted'),
    'file.rename': t('Datoteka preimenovana', 'File renamed'),
    'task.create': t('Zadatak stvoren', 'Task created'),
    'task.update': t('Zadatak promijenjen', 'Task changed'),
    'task.close': t('Zadatak zatvoren', 'Task closed'),
    'task.reopen': t('Zadatak ponovno otvoren', 'Task reopened'),
    'task.delete': t('Zadatak obrisan', 'Task deleted'),
    'user.create': t('Korisnik stvoren', 'User created'),
    'user.update': t('Korisnik promijenjen', 'User changed'),
    'user.delete': t('Korisnik obrisan', 'User deleted'),
    'user.bulk_role': t('Uloga promijenjena za više korisnika', 'Role changed for several users'),
    'document_type.create': t('Vrsta dokumenta stvorena', 'Document type created'),
    'document_type.update': t('Vrsta dokumenta promijenjena', 'Document type changed'),
    'document_type.delete': t('Vrsta dokumenta obrisana', 'Document type deleted'),
    'admin.session_revoke': t('Sesija opozvana', 'Session revoked'),
    'system.migrate_v2': t('Prijenos podataka iz v2', 'Data moved from v2'),
    'system.restore_v2_text': t('Tekst vraćen iz v2', 'Text restored from v2'),
  };
  return labels[action] ?? action;
}

/** Groups for the action filter: "document.", "task." … */
export function actionGroupLabel(prefix: string, t: T): string {
  const labels: Record<string, string> = {
    document: t('Dokumenti', 'Documents'),
    file: t('Datoteke', 'Files'),
    task: t('Zadaci', 'Tasks'),
    user: t('Korisnici', 'Users'),
    document_type: t('Vrste dokumenata', 'Document types'),
    admin: t('Administracija', 'Administration'),
    system: t('Sustav', 'System'),
  };
  return labels[prefix] ?? prefix;
}

export function entityLabel(entityType: string, t: T): string {
  const labels: Record<string, string> = {
    document: t('Dokument', 'Document'),
    task: t('Zadatak', 'Task'),
    file: t('Datoteka', 'File'),
    user: t('Korisnik', 'User'),
    document_type: t('Vrsta dokumenta', 'Document type'),
    version: t('Verzija', 'Version'),
    system: t('Sustav', 'System'),
  };
  return labels[entityType] ?? entityType;
}

const FIELD_LABELS: Record<string, [string, string]> = {
  title: ['naslov', 'title'],
  abstract: ['sažetak', 'abstract'],
  language: ['jezik', 'language'],
  typeId: ['vrsta', 'type'],
  description: ['opis', 'description'],
  assignedTo: ['zaduženi', 'assignee'],
  startsAt: ['početak', 'start'],
  dueAt: ['rok', 'due date'],
  status: ['status', 'status'],
  documentId: ['dokument', 'document'],
  email: ['email', 'email'],
  firstName: ['ime', 'first name'],
  lastName: ['prezime', 'last name'],
  displayName: ['prikazno ime', 'display name'],
  role: ['uloga', 'role'],
  preferredLanguage: ['jezik', 'language'],
  disabled: ['onemogućen', 'disabled'],
  password: ['lozinka', 'password'],
  name: ['naziv', 'name'],
};

const isStatus = (v: unknown): v is DocumentStatus =>
  typeof v === 'string' && ['draft', 'submitted', 'under_review', 'finished', 'graded'].includes(v);
const isMemberRole = (v: unknown): v is MemberRole =>
  typeof v === 'string' && ['owner', 'mentor', 'editor', 'viewer'].includes(v);
const isUserRole = (v: unknown): v is UserRole =>
  typeof v === 'string' && ['user', 'student', 'mentor', 'admin'].includes(v);

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The details of an entry as short readable phrases ("draft → under review", "grade 97",
 * "changed: title, abstract"). Anything not recognised is shown as key: value.
 */
export function describeMetadata(
  entry: AuditEntry,
  t: T,
  labels: Labels,
  userNames: Record<string, string> = {},
): string[] {
  const m = entry.metadata;
  if (!m) return [];
  const out: string[] = [];
  const used = new Set<string>();
  const take = (key: string) => {
    used.add(key);
    return m[key];
  };
  const field = (k: string) => {
    const l = FIELD_LABELS[k];
    return l ? t(l[0], l[1]) : k;
  };
  const role = (v: unknown) =>
    isMemberRole(v) ? labels.memberRole(v) : isUserRole(v) ? labels.userRole(v) : String(v);

  if ('from' in m && 'to' in m) {
    const from = take('from');
    const to = take('to');
    const show = (v: unknown) => (isStatus(v) ? labels.status(v) : role(v));
    out.push(`${show(from)} → ${show(to)}`);
  }
  if ('grade' in m) {
    const g = take('grade');
    out.push(g === null ? t('ocjena uklonjena', 'grade removed') : t(`ocjena ${g}`, `grade ${g}`));
  }
  if ('renewed' in m && take('renewed') === true)
    out.push(t('zamijenjen stari link', 'replaced the old link'));
  if ('fields' in m && Array.isArray(m.fields)) {
    const fields = take('fields') as string[];
    out.push(`${t('promijenjeno', 'changed')}: ${fields.map(field).join(', ')}`);
  }
  if ('from' in m && 'name' in m && !('to' in m)) {
    out.push(`${String(take('from'))} → ${String(take('name'))}`);
  }
  if ('quote' in m && 'suggestion' in m) {
    out.push(`„${String(take('quote'))}” → „${String(take('suggestion'))}”`);
  }
  used.add('commentId');
  if ('title' in m) out.push(`„${String(take('title'))}”`);
  if ('name' in m) out.push(`„${String(take('name'))}”`);
  if ('label' in m && m.label) out.push(`„${String(take('label'))}”`);
  if ('role' in m) out.push(`${t('uloga', 'role')}: ${role(take('role'))}`);
  const person = (v: unknown) => userNames[String(v)] ?? `${t('korisnik', 'user')} #${String(v)}`;
  if ('userId' in m) out.push(person(take('userId')));
  if ('userIds' in m && Array.isArray(m.userIds)) {
    out.push(t(`${m.userIds.length} korisnika`, `${m.userIds.length} users`));
    used.add('userIds');
  }
  if ('assignedTo' in m) {
    const a = take('assignedTo');
    if (a) out.push(`${t('zaduženi', 'assignee')}: ${userNames[String(a)] ?? `#${String(a)}`}`);
  }
  if ('size' in m && typeof m.size === 'number') out.push(bytes(take('size') as number));
  if ('versionNumber' in m)
    out.push(t(`verzija ${take('versionNumber')}`, `version ${m.versionNumber}`));
  // Ids that the object column or a link already says.
  for (const k of ['documentId', 'fileId', 'versionId', 'source']) used.add(k);
  if (m.source === 'v2') out.push(t('iz v2', 'from v2'));
  for (const [k, v] of Object.entries(m)) {
    if (used.has(k)) continue;
    out.push(`${field(k)}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  }
  return out;
}

/** The document an entry belongs to, if any (for a link). */
export function entryDocumentId(entry: AuditEntry): number | null {
  if (entry.entityType === 'document' && entry.entityId) return entry.entityId;
  const id = entry.metadata?.documentId;
  return typeof id === 'number' ? id : null;
}
