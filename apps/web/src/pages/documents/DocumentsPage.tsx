import { useEffect, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type {
  DocumentDetail,
  DocumentSummary,
  DocumentType,
  Language,
  Page,
} from '@poligon/shared';
import { documentStatusSchema } from '@poligon/shared';
import { api, qs } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { StatusBadge, useLabels } from '../../components/StatusBadge';
import { Button } from '../../ui/Button';
import { SelectField, TextAreaField, TextField } from '../../ui/Field';
import { PlusIcon, SearchIcon } from '../../ui/icons';
import { Modal } from '../../ui/Modal';
import { EmptyState, QueryView } from '../../ui/states';

export function useDocumentTypes() {
  return useQuery({
    queryKey: ['document-types'],
    queryFn: async () => (await api.get<{ items: DocumentType[] }>('/document-types')).items,
    staleTime: 5 * 60_000,
  });
}

export default function DocumentsPage() {
  const { t, lang } = useI18n();
  const { user } = useSession();
  const labels = useLabels();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState(params.get('q') ?? '');
  const types = useDocumentTypes();
  // Mentors open documents and add their students (the server enforces this too).
  const canCreate = user?.role === 'mentor' || user?.role === 'admin';

  const status = params.get('status') ?? '';
  const typeId = params.get('typeId') ?? '';
  const scope = params.get('scope') === 'all' ? 'all' : 'mine';
  const page = Number(params.get('page') ?? 1) || 1;
  const q = params.get('q') ?? '';

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const h = window.setTimeout(() => {
      if (search.trim() !== q) update({ q: search.trim() || null });
    }, 300);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const list = useQuery({
    queryKey: ['documents', 'list', { q, status, typeId, scope, page }],
    queryFn: () =>
      api.get<Page<DocumentSummary>>(
        `/documents${qs({ q, status, typeId, scope, page, pageSize: 24 })}`,
      ),
    placeholderData: keepPreviousData,
  });

  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Dokumenti', 'Documents')}</h1>
        {canCreate && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <PlusIcon size={16} /> {t('Novi dokument', 'New document')}
          </Button>
        )}
      </div>
      <div className="filters card">
        <label className="search-input">
          <SearchIcon size={16} />
          <span className="sr-only">{t('Pretraži', 'Search')}</span>
          <input
            className="input"
            type="search"
            placeholder={t('Pretraži po naslovu…', 'Search by title…')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select
          className="select select--inline"
          aria-label="Status"
          value={status}
          onChange={(e) => update({ status: e.target.value || null })}
        >
          <option value="">{t('Svi statusi', 'All statuses')}</option>
          {documentStatusSchema.options.map((s) => (
            <option key={s} value={s}>
              {labels.status(s)}
            </option>
          ))}
        </select>
        <select
          className="select select--inline"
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
        {user?.role === 'admin' && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={scope === 'all'}
              onChange={(e) => update({ scope: e.target.checked ? 'all' : null })}
            />
            {t('Svi dokumenti', 'All documents')}
          </label>
        )}
      </div>
      <QueryView query={list}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title={
                q || status || typeId
                  ? t('Nema dokumenata za ovaj filter', 'No documents match')
                  : t('Još nemate dokumenata', 'No documents yet')
              }
            >
              {!q &&
                !status &&
                !typeId &&
                (canCreate ? (
                  <Button variant="primary" onClick={() => setCreating(true)}>
                    {t('Napravite prvi dokument', 'Create your first document')}
                  </Button>
                ) : (
                  <span className="muted">
                    {t(
                      'Dokument otvara mentor i dodaje vas kao urednika; tada će se pojaviti ovdje.',
                      'Your mentor opens the document and adds you as an editor; it will then show up here.',
                    )}
                  </span>
                ))}
            </EmptyState>
          ) : (
            <>
              <div className="doc-grid">
                {data.items.map((d) => (
                  <Link key={d.id} to={`/documents/${d.id}`} className="card doc-card">
                    <div className="row">
                      <StatusBadge status={d.status} />
                      <span className="badge badge--muted">{d.type.name}</span>
                      {d.grade !== null && <span className="badge badge--success">{d.grade}</span>}
                    </div>
                    <h2 className="doc-card__title">{d.title}</h2>
                    {d.abstract && <p className="doc-card__abstract muted">{d.abstract}</p>}
                    <div className="doc-card__meta muted small">
                      <span>{d.owners.map((o) => o.displayName).join(', ')}</span>
                      {d.mentors.length > 0 && (
                        <span>Mentor: {d.mentors.map((m) => m.displayName).join(', ')}</span>
                      )}
                      <span>
                        {t('Izmijenjeno', 'Updated')} {formatRelative(d.updatedAt, lang)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
              <Pager
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                onPage={(p) => update({ page: String(p) })}
              />
            </>
          )
        }
      </QueryView>
      {canCreate && <CreateDocumentModal open={creating} onClose={() => setCreating(false)} />}
    </main>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label={t('Stranice', 'Pages')}>
      <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ‹
      </Button>
      <span className="muted small">
        {page} / {pages}
      </span>
      <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        ›
      </Button>
    </nav>
  );
}

function CreateDocumentModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const types = useDocumentTypes();
  const [form, setForm] = useState({
    title: '',
    typeId: '',
    abstract: '',
    language: lang as Language,
  });

  const create = useMutation({
    mutationFn: () =>
      api.post<{ document: DocumentDetail }>('/documents', {
        title: form.title,
        typeId: Number(form.typeId),
        abstract: form.abstract.trim() || null,
        language: form.language,
      }),
    onSuccess: ({ document }) => {
      void queryClient.invalidateQueries({ queryKey: ['documents'] });
      onClose();
      navigate(`/documents/${document.id}`);
    },
    onError: toast.error,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('Novi dokument', 'New document')}
      footer={
        <>
          <Button onClick={onClose}>{t('Odustani', 'Cancel')}</Button>
          <Button variant="primary" type="submit" form="create-doc" loading={create.isPending}>
            {t('Napravi', 'Create')}
          </Button>
        </>
      }
    >
      <form id="create-doc" className="stack" onSubmit={submit}>
        <TextField
          label={t('Naslov', 'Title')}
          required
          maxLength={255}
          autoFocus
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
        />
        <div className="form-grid">
          <SelectField
            label={t('Vrsta rada', 'Document type')}
            required
            value={form.typeId}
            onChange={(e) => setForm({ ...form, typeId: e.target.value })}
          >
            <option value="" disabled>
              {t('Odaberite…', 'Choose…')}
            </option>
            {types.data?.map((ty) => (
              <option key={ty.id} value={ty.id}>
                {ty.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={t('Jezik', 'Language')}
            value={form.language}
            onChange={(e) => setForm({ ...form, language: e.target.value as Language })}
          >
            <option value="hr">Hrvatski</option>
            <option value="en">English</option>
          </SelectField>
        </div>
        <TextAreaField
          label={t('Sažetak (neobavezno)', 'Abstract (optional)')}
          rows={4}
          maxLength={5000}
          value={form.abstract}
          onChange={(e) => setForm({ ...form, abstract: e.target.value })}
        />
      </form>
    </Modal>
  );
}
