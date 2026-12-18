import { describe, expect, it } from 'vitest';
import type { DocumentAction, DocumentStatus, MemberRole } from './documents.js';
import { assignableMemberRoles, documentPermissions, submitTransition } from './document-policy.js';
import type { UserRole } from './roles.js';

const can = (role: UserRole, memberRole: MemberRole | null, status: DocumentStatus = 'draft') =>
  documentPermissions({ role, memberRole }, status);
const has = (set: Set<DocumentAction>, ...actions: DocumentAction[]) =>
  actions.every((a) => set.has(a));

describe('documentPermissions', () => {
  it('gives admins every action even without membership', () => {
    expect(has(can('admin', null), 'view', 'delete', 'grade', 'manage_members')).toBe(true);
  });

  it('gives non-members nothing, whatever their global role', () => {
    for (const role of ['user', 'student', 'mentor'] as const) {
      expect(can(role, null).size).toBe(0);
    }
  });

  it('a mentor (global role) cannot edit a document they are not on (v2 allowed it)', () => {
    expect(can('mentor', null).has('edit_content')).toBe(false);
  });

  it('viewers can only view and comment', () => {
    expect([...can('student', 'viewer')]).toEqual(['view', 'comment']);
  });

  it('owners and mentors moderate comments; editors only comment', () => {
    expect(has(can('mentor', 'owner'), 'comment', 'moderate_comments')).toBe(true);
    expect(has(can('mentor', 'mentor'), 'comment', 'moderate_comments')).toBe(true);
    expect(has(can('student', 'editor'), 'comment')).toBe(true);
    expect(can('student', 'editor').has('moderate_comments')).toBe(false);
  });

  it('editors write and submit, but cannot manage, grade, change status or delete', () => {
    const p = can('student', 'editor');
    expect(has(p, 'view', 'edit_content', 'edit_abstract', 'submit')).toBe(true);
    for (const a of [
      'manage_members',
      'grade',
      'change_status',
      'delete',
      'edit_details',
      'create_version',
      'manage_tasks',
    ] as const) {
      expect(p.has(a)).toBe(false);
    }
  });

  it('editors lose write access once the document is finished or graded', () => {
    expect(can('student', 'editor', 'finished').has('edit_content')).toBe(false);
    expect(can('student', 'editor', 'graded').has('edit_content')).toBe(false);
    expect(can('student', 'editor', 'under_review').has('edit_content')).toBe(true);
  });

  it('only mentors grade; an owner who is not a mentor cannot', () => {
    expect(can('mentor', 'mentor').has('grade')).toBe(true);
    expect(can('mentor', 'owner').has('grade')).toBe(true);
    expect(can('student', 'owner').has('grade')).toBe(false);
    expect(can('student', 'mentor').has('grade')).toBe(false);
  });

  it('owners manage members and delete; mentors do not', () => {
    expect(has(can('mentor', 'owner'), 'manage_members', 'delete')).toBe(true);
    expect(can('mentor', 'mentor').has('manage_members')).toBe(false);
    expect(can('mentor', 'mentor').has('delete')).toBe(false);
  });

  it('owners, mentors and editors add tasks; only owners and mentors manage all of them', () => {
    expect(has(can('student', 'editor'), 'create_task')).toBe(true);
    expect(has(can('mentor', 'mentor'), 'create_task', 'manage_tasks')).toBe(true);
    expect(has(can('mentor', 'owner'), 'create_task', 'manage_tasks')).toBe(true);
    expect(can('student', 'viewer').has('create_task')).toBe(false);
  });

  it('everyone but viewers may compile the PDF', () => {
    expect(can('student', 'editor', 'graded').has('render')).toBe(true);
    expect(can('mentor', 'mentor').has('render')).toBe(true);
    expect(can('student', 'viewer').has('render')).toBe(false);
  });

  it('submit is only possible from draft or submitted', () => {
    expect(can('student', 'editor', 'under_review').has('submit')).toBe(false);
    expect(submitTransition('draft')).toBe('submitted');
    expect(submitTransition('submitted')).toBe('draft');
    expect(submitTransition('graded')).toBeNull();
  });
});

describe('assignableMemberRoles', () => {
  it('owners can only add editors and viewers; admins anything', () => {
    expect(assignableMemberRoles({ role: 'mentor', memberRole: 'owner' })).toEqual([
      'editor',
      'viewer',
    ]);
    expect(assignableMemberRoles({ role: 'admin', memberRole: null })).toContain('mentor');
    expect(assignableMemberRoles({ role: 'mentor', memberRole: 'mentor' })).toEqual([]);
  });
});
