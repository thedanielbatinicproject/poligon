import type { DocumentAction, DocumentStatus, MemberRole } from './documents.js';
import type { UserRole } from './roles.js';

export type PolicySubject = {
  /** The user's global role. */
  role: UserRole;
  /** The user's role on this document, or null if not a member. */
  memberRole: MemberRole | null;
};

/** Statuses in which a student (editor) can no longer change the text. */
const LOCKED_FOR_EDITORS: readonly DocumentStatus[] = ['finished', 'graded'];
/** Statuses from which a document can be submitted or withdrawn by its writers. */
const SUBMITTABLE: readonly DocumentStatus[] = ['draft', 'submitted'];

const ALL_ACTIONS: readonly DocumentAction[] = [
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
  'comment',
  'moderate_comments',
];

/**
 * What a user may do with a document. This is the single source of truth: the server enforces
 * it and sends the result to the browser so the UI shows exactly the allowed actions.
 *
 * - admin: everything, on every document
 * - owner (manages the document, usually the mentor who created it): everything on it;
 *   grading only if they are a mentor
 * - mentor (supervises): edit, change status, grade, save official versions, see the audit log,
 *   share the PDF by public link
 * - editor (writes, usually the student): edit the text and abstract, submit and withdraw;
 *   the text is read-only once the document is finished or graded
 * - viewer: read only, but may comment
 *
 * Comments: every member comments and replies; owners and mentors also delete anyone's
 * comments (moderate_comments). Resolving a thread and accepting a suggested change need the
 * right to edit the text (or, for resolving, being the one who started the thread).
 *
 * Rendering (compiling the PDF) is open to everyone but viewers, who only read the last PDF.
 *
 * Tasks: owners, mentors and editors add tasks (create_task); owners and mentors edit and delete
 * anyone's task on the document (manage_tasks). Everyone else edits only the tasks they created.
 */
export function documentPermissions(
  subject: PolicySubject,
  status: DocumentStatus,
): Set<DocumentAction> {
  if (subject.role === 'admin') return new Set(ALL_ACTIONS);

  const allowed = new Set<DocumentAction>();
  const add = (...actions: DocumentAction[]) => actions.forEach((a) => allowed.add(a));
  const canGrade = subject.role === 'mentor';
  const submittable = SUBMITTABLE.includes(status);

  switch (subject.memberRole) {
    case 'owner':
      add('view', 'edit_content', 'edit_abstract', 'edit_details', 'manage_members');
      add('change_status', 'create_version', 'render', 'create_task', 'manage_tasks');
      add('view_audit', 'share', 'delete', 'comment', 'moderate_comments');
      if (submittable) add('submit');
      if (canGrade) add('grade');
      break;
    case 'mentor':
      add('view', 'edit_content', 'edit_abstract', 'edit_details', 'change_status');
      add('create_version', 'render', 'create_task', 'manage_tasks', 'view_audit', 'share');
      add('comment', 'moderate_comments');
      if (submittable) add('submit');
      if (canGrade) add('grade');
      break;
    case 'editor':
      add('view', 'render', 'create_task', 'comment');
      if (!LOCKED_FOR_EDITORS.includes(status)) add('edit_content', 'edit_abstract');
      if (submittable) add('submit');
      break;
    case 'viewer':
      add('view', 'comment');
      break;
    case null:
      break;
  }
  return allowed;
}

/** The status change the 'submit' action performs: submit a draft, or withdraw a submission. */
export function submitTransition(status: DocumentStatus): DocumentStatus | null {
  if (status === 'draft') return 'submitted';
  if (status === 'submitted') return 'draft';
  return null;
}

/** Member roles a user may assign or remove on a document. */
export function assignableMemberRoles(subject: PolicySubject): MemberRole[] {
  if (subject.role === 'admin') return ['owner', 'mentor', 'editor', 'viewer'];
  if (subject.memberRole === 'owner') return ['editor', 'viewer'];
  return [];
}
