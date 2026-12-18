import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import type { CurrentUser, DocumentDetail, DocumentFile, TexEngine } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useDocumentRoom, useSocketEvent } from '../../lib/realtime';
import { useDocumentViewState } from '../../lib/preferences';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { DiagnosticsList } from '../../components/DiagnosticsList';
import { PdfPreview } from '../../components/PdfPreview';
import { StatusBadge } from '../../components/StatusBadge';
import { useCollab, type CollabStatus } from '../../editor/collab';
import { goToLine, LatexEditor, type EditorHandle } from '../../editor/LatexEditor';
import { Button } from '../../ui/Button';
import { Modal } from '../../ui/Modal';
import { BackIcon, PlayIcon } from '../../ui/icons';
import { ErrorState, Loading, Spinner } from '../../ui/states';
import { Tabs } from '../../ui/Tabs';
import { DetailsPanel } from './DetailsPanel';
import { FilesPanel } from './FilesPanel';
import { VersionsPanel } from './VersionsPanel';
import { DocumentTasksPanel } from '../tasks/DocumentTasksPanel';
import { can, docKey, useDocumentQuery, usePdf, useRender } from './useDocument';

const PANELS = ['pdf', 'files', 'versions', 'tasks', 'details'] as const;
type Panel = (typeof PANELS)[number];
const isPanel = (p: string | undefined): p is Panel => PANELS.includes(p as Panel);

export default function DocumentPage() {
  const { id: rawId } = useParams();
  const id = Number(rawId);
  const { t } = useI18n();
  const { user } = useSession();
  const doc = useDocumentQuery(id);

  if (!Number.isSafeInteger(id) || id < 1)
    return <ErrorState error={new Error(t('Neispravan dokument', 'Invalid document'))} />;
  if (doc.isPending) return <Loading />;
  if (doc.isError) {
    return (
      <main className="page">
        <ErrorState error={doc.error} retry={() => void doc.refetch()} />
        <Link to="/documents">{t('Natrag na dokumente', 'Back to documents')}</Link>
      </main>
    );
  }
  return <Workspace doc={doc.data} user={user!} />;
}

function Workspace({ doc, user }: { doc: DocumentDetail; user: CurrentUser }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const viewState = useDocumentViewState(doc.id);
  const [panel, setPanelState] = useState<Panel>(() =>
    isPanel(viewState.initial?.panel) ? viewState.initial.panel : 'pdf',
  );
  const setPanel = useCallback(
    (p: Panel) => {
      setPanelState(p);
      viewState.update({ panel: p });
    },
    [viewState],
  );
  const [pickingImage, setPickingImage] = useState(false);
  const editor = useRef<EditorHandle | null>(null);
  const collab = useCollab(doc.id, user);
  const render = useRender(doc.id);
  const pdf = usePdf(doc.id, render.data?.hasPdf ? render.data.pdfRenderedAt : null);
  const [engine, setEngine] = useState<TexEngine | null>(null);
  useDocumentRoom(doc.id);

  const files = useQuery({
    queryKey: ['documents', 'files', doc.id],
    queryFn: async () =>
      (await api.get<{ items: DocumentFile[] }>(`/documents/${doc.id}/files`)).items,
  });
  const fileNames = useMemo(() => files.data?.map((f) => f.name) ?? [], [files.data]);

  // Permissions can change while the page is open (role changed, document finished).
  const refreshDoc = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: docKey(doc.id) }),
    [doc.id, queryClient],
  );
  useEffect(() => {
    if (collab.accessEpoch > 0) refreshDoc();
  }, [collab.accessEpoch, refreshDoc]);
  useSocketEvent(
    'document.access_changed',
    useCallback(
      (p: { documentId: number }) => p.documentId === doc.id && refreshDoc(),
      [doc.id, refreshDoc],
    ),
  );
  useSocketEvent(
    'document.deleted',
    useCallback(
      (p: { documentId: number }) => {
        if (p.documentId !== doc.id) return;
        toast.show(t('Dokument je obrisan.', 'The document was deleted.'));
        navigate('/documents', { replace: true });
      },
      [doc.id, navigate, t, toast],
    ),
  );

  const currentEngine = engine ?? render.data?.engine ?? 'pdflatex';
  const compile = useMutation({
    mutationFn: () => api.post(`/documents/${doc.id}/render`, { engine: currentEngine }),
    onSuccess: () => {
      void render.refetch();
      setPanel('pdf');
    },
    onError: toast.error,
  });
  const canRender = can(doc, 'render');
  const runCompile = useCallback(() => {
    if (canRender && !compile.isPending) compile.mutate();
  }, [canRender, compile]);

  // Changes are saved continuously; Ctrl+S says whether everything has reached the server.
  const saveNow = useCallback(() => {
    if (collab.status === 'connected' && collab.synced) {
      toast.success(t('Sve izmjene su spremljene.', 'All changes are saved.'));
    } else {
      toast.show(
        t(
          'Nema veze s poslužiteljem – izmjene će se spremiti čim se veza vrati.',
          'No connection – changes will be saved as soon as it is back.',
        ),
        'error',
      );
    }
  }, [collab.status, collab.synced, t, toast]);

  // The same shortcuts when the focus is outside the editor (PDF, panels, buttons).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        saveNow();
      } else if (key === 'e' || key === 'enter') {
        e.preventDefault();
        runCompile();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [runCompile, saveNow]);

  const images = useMemo(() => files.data?.filter((f) => f.kind === 'image') ?? [], [files.data]);
  const insertImage = (name: string) => {
    setPickingImage(false);
    const view = editor.current?.view;
    if (!view) return;
    const text = `\\includegraphics[width=0.8\\textwidth]{${name}}`;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
    });
    view.focus();
  };

  const r = render.data;
  const rendering = r?.state === 'queued' || r?.state === 'running';
  const readOnly =
    !can(doc, 'edit_content') || collab.status === 'gone' || collab.status === 'signed_out';

  const tabs: { key: Panel; label: string }[] = [
    { key: 'pdf', label: 'PDF' },
    { key: 'files', label: t('Datoteke', 'Files') },
    { key: 'versions', label: t('Verzije', 'Versions') },
    { key: 'tasks', label: t('Zadaci', 'Tasks') },
    { key: 'details', label: t('Detalji', 'Details') },
  ];

  return (
    <main className="workspace">
      <div className="workspace__bar glass">
        <Link to="/documents" className="btn btn--icon btn--ghost" aria-label={t('Natrag', 'Back')}>
          <BackIcon />
        </Link>
        <div className="workspace__title">
          <h1 title={doc.title}>{doc.title}</h1>
          <div className="row small">
            <StatusBadge status={doc.status} />
            {doc.grade !== null && (
              <span className="badge badge--success">
                {t('Ocjena', 'Grade')}: {doc.grade}
              </span>
            )}
            {readOnly && (
              <span className="badge badge--muted">{t('Samo čitanje', 'Read only')}</span>
            )}
            <ConnectionBadge status={collab.status} synced={collab.synced} />
          </div>
        </div>
        <div className="peers" aria-label={t('Trenutno uređuju', 'Currently editing')}>
          {collab.peers.slice(0, 6).map((p) => (
            <span key={p.clientId} className="peer" style={{ background: p.color }} title={p.name}>
              {p.name.slice(0, 1)}
            </span>
          ))}
        </div>
        <span className="grow" />
        {canRender && (
          <>
            <select
              className="select select--inline"
              aria-label={t('LaTeX pogon', 'LaTeX engine')}
              value={currentEngine}
              onChange={(e) => setEngine(e.target.value as TexEngine)}
            >
              <option value="pdflatex">pdfLaTeX</option>
              <option value="xelatex">XeLaTeX</option>
              <option value="lualatex">LuaLaTeX</option>
            </select>
            <Button
              variant="primary"
              onClick={runCompile}
              loading={compile.isPending || rendering}
              title="Ctrl+E"
            >
              {!(compile.isPending || rendering) && <PlayIcon size={16} />}
              {rendering ? t('Kompajliranje…', 'Compiling…') : t('Kompajliraj', 'Compile')}
            </Button>
          </>
        )}
      </div>

      <div className="workspace__body">
        <section className="workspace__editor card card--flush">
          {collab.status === 'gone' && (
            <div className="alert">
              {t('Dokument više nije dostupan.', 'This document is no longer available.')}
            </div>
          )}
          {collab.status === 'signed_out' && (
            <div className="alert">
              {t(
                'Sesija je istekla. Prijavite se ponovno.',
                'Your session ended. Please sign in again.',
              )}
            </div>
          )}
          {collab.extension && collab.ready && viewState.ready ? (
            <LatexEditor
              key={doc.id}
              label={t('LaTeX izvor', 'LaTeX source')}
              collab={collab.extension}
              initialText={collab.text?.toString() ?? ''}
              readOnly={readOnly}
              diagnostics={r?.diagnostics}
              files={fileNames}
              onSave={saveNow}
              onCompile={runCompile}
              onInsertImage={readOnly ? undefined : () => setPickingImage(true)}
              initialView={viewState.initial}
              onViewChange={viewState.update}
              onReady={(h) => (editor.current = h)}
            />
          ) : (
            <div className="state">
              <Spinner
                label={
                  collab.status === 'offline'
                    ? t('Nema veze, pokušavam ponovno…', 'Offline, retrying…')
                    : t('Povezivanje…', 'Connecting…')
                }
              />
            </div>
          )}
          {r && (
            <div className="workspace__status small">
              {r.state === 'failed' && (
                <span className="badge badge--danger">
                  {t('Kompajliranje nije uspjelo', 'Compile failed')}
                </span>
              )}
              {r.state === 'succeeded' && r.durationMs !== null && (
                <span className="muted">
                  {t('Kompajlirano', 'Compiled')}{' '}
                  {r.finishedAt ? formatRelative(r.finishedAt, lang) : ''} ·{' '}
                  {(r.durationMs / 1000).toFixed(1)} s
                </span>
              )}
              {r.hasPdf && !r.pdfUpToDate && !rendering && (
                <span className="muted">
                  {t('PDF je stariji od teksta', 'PDF is older than the text')}
                </span>
              )}
              {r.error && <span className="diag--error">{r.error}</span>}
              <a
                className="btn btn--link"
                href={`/api/documents/${doc.id}/render/log`}
                target="_blank"
                rel="noreferrer"
              >
                {t('Cijeli log', 'Full log')}
              </a>
            </div>
          )}
          <DiagnosticsList
            items={r?.diagnostics ?? []}
            onSelect={(line) => editor.current && goToLine(editor.current.view, line)}
          />
        </section>

        <section className="workspace__side card card--flush">
          <Tabs
            tabs={tabs}
            active={panel}
            onChange={setPanel}
            label={t('Ploče dokumenta', 'Document panels')}
          />
          <div className="workspace__panel">
            {panel === 'pdf' &&
              (pdf.isFetching && !pdf.data ? (
                <Loading />
              ) : (
                <PdfPreview
                  blob={r?.hasPdf ? (pdf.data ?? null) : null}
                  title={t('Pregled PDF-a', 'PDF preview')}
                />
              ))}
            {panel === 'files' && <FilesPanel doc={doc} />}
            {panel === 'versions' && <VersionsPanel doc={doc} pdfUpToDate={!!r?.pdfUpToDate} />}
            {panel === 'tasks' && <DocumentTasksPanel doc={doc} />}
            {panel === 'details' && <DetailsPanel doc={doc} />}
          </div>
        </section>
      </div>

      <Modal
        open={pickingImage}
        onClose={() => setPickingImage(false)}
        title={t('Umetni sliku', 'Insert image')}
      >
        {images.length === 0 ? (
          <p className="muted">
            {t(
              'Dokument nema slika. Dodajte ih u ploči Datoteke.',
              'This document has no images. Add them in the Files panel.',
            )}
          </p>
        ) : (
          <div className="list">
            {images.map((f) => (
              <button
                key={f.id}
                className="list-item list-item--button image-pick"
                onClick={() => insertImage(f.name)}
              >
                <img className="file-thumb" src={f.url} alt="" loading="lazy" />
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        )}
      </Modal>
    </main>
  );
}

function ConnectionBadge({ status, synced }: { status: CollabStatus; synced: boolean }) {
  const { t } = useI18n();
  if (status === 'connected' && synced)
    return (
      <span
        className="dot dot--ok"
        title={t('Spojeno, izmjene se spremaju', 'Connected, changes are saved')}
      />
    );
  if (status === 'connecting')
    return <span className="dot dot--warn" title={t('Povezivanje…', 'Connecting…')} />;
  return (
    <span className="badge badge--warning">
      {t('Izvan mreže – izmjene čekaju', 'Offline – changes pending')}
    </span>
  );
}
