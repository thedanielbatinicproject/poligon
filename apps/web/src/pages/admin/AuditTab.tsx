import { AuditLog } from '../../components/history/AuditLog';

export function AuditTab() {
  return (
    <section className="card">
      <AuditLog endpoint="/admin/audit" queryKey={['admin', 'audit']} wholeLog />
    </section>
  );
}
