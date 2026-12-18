import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import type { DocumentDetail, DocumentListPage, DocumentStatus } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatDateTime, formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { StatusBadge, useLabels } from '../../components/StatusBadge';
import { Button } from '../../ui/Button';
import { PlusIcon, SearchIcon } from '../../ui/icons';
import { Pager } from '../../ui/Pager';
import { EmptyState, QueryView } from '../../ui/states';
import { useDebounced } from '../../components/history/filters';
import { DocumentTasksPanel } from '../tasks/DocumentTasksPanel';
import { DeleteDocument, DetailsForm, History, Members, Workflow } from '../documents/DetailsPanel';
import { CreateDocumentModal, useDocumentTypes } from '../documents/DocumentsPage';
import { FilesPanel } from '../documents/FilesPanel';
import { SharePanel } from '../documents/SharePanel';
import { VersionsPanel } from '../documents/VersionsPanel';
import { can, useDocumentQuery, useRender } from '../documents/useDocument';

/** Statuses in the order a mentor deals with them: what waits for them first. */
const STATUS_ORDER: DocumentStatus[] = ['under_review', 'submitted', 'draft', 'graded', 'finished'];

/**
 * The mentor panel (v2 had one): every document a mentor supervises in one list, with counts
 * per status, and the selected one's details, members, workflow and grade, tasks, versions,
 * files and history side by side, without opening the editor.
 */
export default function MentorPage() {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const labels = useLabels();
  const types = useDocumentTypes();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const q = useDebounced(search.trim());

  const status = (params.get('status') ?? '') as DocumentStatus | '';
  const typeId = params.get('typeId') ?? '';
  const scope = params.get('scope') === 'all' && user?.role === 'admin' ? 'all' : 'mine';
  const sort = params.get('sort') ?? 'updated';
  const page = Number(params.get('page') ?? 1) || 1;
  const selected = Number(params.get('doc')) || null;

  const update = (patch: Record<string, string | number | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v !== null && v !== '') next.set(k, String(v));
      else next.delete(k);
    }
    if (!('page' in patch) && !('doc' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (q !== (params.get('q') ?? '')) update({ q: q || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const list = useQuery({
    queryKey: ['documents', 'list', 'mentor', { q, status, typeId, scope, sort, page }],
    queryFn: () =>
      api.get<DocumentListPage>(
        `/documents${qs({ q, status, typeId, scope, sort, page, pageSize: 20 })}`,
      ),
    placeholderData: keepPreviousData,
  });

  // Open the first document that waits for review when nothing is selected yet.
  useEffect(() => {
    if (selected || !list.data?.items.length) return;
    const first = list.data.items.find((d) => d.status === 'under_review') ?? list.data.items[0];
    if (first) update({ doc: first.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, selected]);

  const counts = list.data?.statusCounts;
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <main className="page page--wide">
      <div className="page-head">
        <h1>{t('Mentorski panel', 'Mentor panel')}</h1>
        <div className="row">
          <Button onClick={() => void queryClient.invalidateQueries({ queryKey: ['documents'] })}>
            {t('Osvježi', 'Refresh')}
          </Button>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <PlusIcon size={16} /> {t('Novi dokument', 'New document')}
          </Button>
        </div>
      </div>

      <div className="status-chips" role="group" aria-label="Status">
        <button
          type="button"
          className={`status-chip${status === '' ? ' status-chip--active' : ''}`}
          onClick={() => update({ status: null })}
        >
          {t('Svi', 'All')} <span className="status-chip__n">{total}</span>
        </button>
        {STATUS_ORDER.map((s) => (
          <button
            key={s}
            type="button"
            className={`status-chip status-chip--${s}${status === s ? ' status-chip--active' : ''}`}
            onClick={() => update({ status: status === s ? null : s })}
          >
            {labels.status(s)} <span className="status-chip__n">{counts?.[s] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="mentor-layout">
        <aside className="card mentor-list">
          <label className="search-input">
            <SearchIcon size={16} />
            <span className="sr-only">{t('Pretraži', 'Search')}</span>
            <input
              className="input"
              type="search"
              placeholder={t('Naslov, sažetak ili #ID…', 'Title, abstract or #ID…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="row">
            <select
              className="select select--inline select--sm"
              aria-label={t('Vrsta', 'Type')}
              value={typeId}
              onChange={(e) => update({ typeId: e.target.value || null })}
            >
              <option value="">{t('Sve vrste', 'All types')}</option>
              {types.data?.map((ty) => (
                <option key={ty.id} value={ty.id}>
                  {ty.name}
                </option>
              ))}
            </select>
            <select
              className="select select--inline select--sm"
              aria-label={t('Poredak', 'Order')}
              value={sort}
              onChange={(e) =>
                update({ sort: e.target.value === 'updated' ? null : e.target.value })
              }
            >
              <option value="updated">{t('Zadnje mijenjani', 'Last changed')}</option>
              <option value="created">{t('Najnoviji', 'Newest')}</option>
              <option value="title">{t('Po naslovu', 'By title')}</option>
              <option value="status">{t('Po statusu', 'By status')}</option>
            </select>
            {user?.role === 'admin' && (
              <select
                className="select select--inline select--sm"
                aria-label={t('Opseg', 'Scope')}
                value={scope}
                onChange={(e) => update({ scope: e.target.value === 'all' ? 'all' : null })}
              >
                <option value="mine">{t('Moji dokumenti', 'My documents')}</option>
                <option value="all">{t('Svi dokumenti', 'All documents')}</option>
              </select>
            )}
          </div>
          <QueryView query={list}>
            {(data) =>
              data.items.length === 0 ? (
                <EmptyState title={t('Nema dokumenata.', 'No documents.')} />
              ) : (
                <>
                  <ul className="mentor-docs">
                    {data.items.map((d) => {
                      const students = d.editors.length ? d.editors : d.owners;
                      return (
                        <li key={d.id}>
                          <button
                            type="button"
                            className={`mentor-doc${d.id === selected ? ' mentor-doc--active' : ''}`}
                            aria-current={d.id === selected ? 'true' : undefined}
                            onClick={() => update({ doc: d.id })}
                          >
                            <span className="mentor-doc__title">{d.title}</span>
                            <span className="mentor-doc__meta">
                              <StatusBadge status={d.status} />
                              <span className="muted small">
                                {d.type.name} · #{d.id}
                              </span>
                            </span>
                            <span className="muted small">
                              {students.map((u) => u.displayName).join(', ') || '—'} ·{' '}
                              {formatRelative(d.updatedAt, lang)}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <Pager
                    page={data.page}
                    pageSize={data.pageSize}
                    total={data.total}
                    onPage={(p) => update({ page: p })}
                  />
                </>
              )
            }
          </QueryView>
        </aside>

        <section className="mentor-detail">
          {selected ? (
            <MentorDocument key={selected} id={selected} onDeleted={() => update({ doc: null })} />
          ) : (
            <div className="card">
              <EmptyState title={t('Odaberite dokument', 'Pick a document')}>
                {t(
                  'Odaberite dokument s popisa ili stvorite novi.',
                  'Pick a document from the list or create a new one.',
                )}
              </EmptyState>
            </div>
          )}
        </section>
      </div>

      <CreateDocumentModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => update({ doc: id })}
      />
    </main>
  );
}

function MentorDocument({ id, onDeleted }: { id: number; onDeleted: () => void }) {
  const { t, lang } = useI18n();
  const doc = useDocumentQuery(id);
  return (
    <QueryView query={doc}>
      {(d) => (
        <div className="stack">
          <div className="card mentor-head">
            <div>
              <h2 className="mentor-head__title">{d.title}</h2>
              <div className="row muted small">
                <StatusBadge status={d.status} />
                <span>{d.type.name}</span>
                <span>#{d.id}</span>
                <span>
                  {t('stvoren', 'created')} {formatDateTime(d.createdAt, lang)}
                </span>
                <span>
                  {t('mijenjan', 'changed')} {formatDateTime(d.updatedAt, lang)}
                </span>
                {d.grade !== null && (
                  <span>
                    {t('ocjena', 'grade')} <strong>{d.grade}</strong>
                  </span>
                )}
              </div>
            </div>
            <Link className="btn btn--primary" to={`/documents/${d.id}`}>
              {t('Otvori u editoru', 'Open in editor')}
            </Link>
          </div>
          <StatusBanner doc={d} />
          <div className="mentor-grid">
            <div className="stack">
              <DetailsForm key={`${d.title}|${d.type.id}|${d.language}|${d.abstract}`} doc={d} />
              <Workflow key={d.grade ?? 'none'} doc={d} />
              <Members doc={d} />
              <SharePanel doc={d} />
              <History doc={d} />
              {can(d, 'delete') && <DeleteDocument doc={d} onDeleted={onDeleted} />}
            </div>
            <div className="stack">
              <MentorSection title={t('Zadaci', 'Tasks')}>
                <DocumentTasksPanel doc={d} />
              </MentorSection>
              <MentorVersions doc={d} />
              <MentorSection title={t('Datoteke', 'Files')}>
                <FilesPanel doc={d} />
              </MentorSection>
            </div>
          </div>
        </div>
      )}
    </QueryView>
  );
}

function MentorSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card mentor-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function MentorVersions({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const render = useRender(doc.id);
  return (
    <MentorSection title={t('Verzije', 'Versions')}>
      <VersionsPanel doc={doc} pdfUpToDate={!!render.data?.pdfUpToDate} />
    </MentorSection>
  );
}

/** What the status asks of a mentor, said plainly at the top. */
function StatusBanner({ doc }: { doc: DocumentDetail }) {
  const { t } = useI18n();
  const text: Partial<Record<DocumentStatus, [string, string, string]>> = {
    under_review: [
      'warning',
      t(
        'Dokument čeka pregled. Studenti ga ne mogu mijenjati dok ga ne ocijenite ili vratite u skicu.',
        'The document waits for review. Students cannot change it until you grade it or return it to draft.',
      ),
      t('U pregledu', 'Under review'),
    ],
    submitted: [
      'warning',
      t('Dokument je predan fakultetu.', 'The document is submitted to the faculty.'),
      t('Predano', 'Submitted'),
    ],
    graded: [
      'info',
      doc.grade !== null
        ? t(`Dokument je ocijenjen: ${doc.grade}.`, `The document is graded: ${doc.grade}.`)
        : t('Dokument je ocijenjen.', 'The document is graded.'),
      t('Ocijenjeno', 'Graded'),
    ],
    finished: [
      'success',
      t('Fakultet je prihvatio dokument.', 'The faculty accepted the document.'),
      t('Završeno', 'Finished'),
    ],
  };
  const entry = text[doc.status];
  if (!entry) return null;
  return (
    <div className={`banner banner--${entry[0]}`} role="status">
      <strong>{entry[2]}</strong> {entry[1]}
    </div>
  );
}
