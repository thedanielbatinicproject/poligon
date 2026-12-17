import type { ReactNode } from 'react';

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="page auth-page">
      <section className="card auth-card">
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}

/** Field errors from a 400 answer, keyed by field name. */
export function fieldErrors(err: unknown): Record<string, string> {
  const fields = (err as { fields?: Record<string, string> } | null)?.fields;
  return fields ?? {};
}
