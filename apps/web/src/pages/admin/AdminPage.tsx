import { useSearchParams } from 'react-router';
import { useI18n } from '../../lib/i18n';
import { Tabs } from '../../ui/Tabs';
import { AuditTab } from './AuditTab';
import { DocumentTypesTab } from './DocumentTypesTab';
import { OverviewTab } from './OverviewTab';
import { SessionsTab } from './SessionsTab';
import { UsersTab } from './UsersTab';

type Tab = 'overview' | 'users' | 'types' | 'audit' | 'sessions';
const TABS: Tab[] = ['overview', 'users', 'types', 'audit', 'sessions'];

export default function AdminPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw && TABS.includes(raw) ? raw : 'overview';
  return (
    <main className="page page--wide admin">
      <div className="page-head">
        <h1>{t('Administracija', 'Administration')}</h1>
      </div>
      <Tabs
        label={t('Odjeljci', 'Sections')}
        active={tab}
        onChange={(next) => setParams({ tab: next }, { replace: true })}
        tabs={[
          { key: 'overview', label: t('Pregled', 'Overview') },
          { key: 'users', label: t('Korisnici', 'Users') },
          { key: 'types', label: t('Vrste dokumenata', 'Document types') },
          { key: 'audit', label: t('Zapis aktivnosti', 'Audit log') },
          { key: 'sessions', label: t('Sesije', 'Sessions') },
        ]}
      />
      <div className="admin__body">
        {tab === 'overview' && <OverviewTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'types' && <DocumentTypesTab />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'sessions' && <SessionsTab />}
      </div>
    </main>
  );
}
