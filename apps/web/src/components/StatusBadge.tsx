import type { DocumentStatus, MemberRole, UserRole } from '@poligon/shared';
import { useI18n } from '../lib/i18n';

export function useLabels() {
  const { t } = useI18n();
  return {
    status: (s: DocumentStatus) =>
      ({
        draft: t('Skica', 'Draft'),
        submitted: t('Predano', 'Submitted'),
        under_review: t('U pregledu', 'Under review'),
        finished: t('Završeno', 'Finished'),
        graded: t('Ocijenjeno', 'Graded'),
      })[s],
    memberRole: (r: MemberRole) =>
      ({
        owner: t('Vlasnik', 'Owner'),
        mentor: 'Mentor',
        editor: t('Urednik', 'Editor'),
        viewer: t('Čitatelj', 'Viewer'),
      })[r],
    userRole: (r: UserRole) =>
      ({ user: t('Korisnik', 'User'), student: 'Student', mentor: 'Mentor', admin: 'Admin' })[r],
  };
}

const STATUS_CLASS: Record<DocumentStatus, string> = {
  draft: 'badge--muted',
  submitted: 'badge--warning',
  under_review: 'badge--warning',
  finished: 'badge--success',
  graded: 'badge--success',
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  const labels = useLabels();
  return <span className={`badge ${STATUS_CLASS[status]}`}>{labels.status(status)}</span>;
}
