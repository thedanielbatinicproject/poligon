import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import type {
  CurrentUser,
  DocumentComment,
  DocumentDetail,
  PdfBox,
  SourcePlace,
  TexEngine,
} from '@poligon/shared';
import { fileTextName } from '@poligon/shared';
import { api } from '../../lib/api';
import { formatRelative } from '../../lib/format';
import { useI18n } from '../../lib/i18n';
import { useDocumentRoom, useSocketEvent } from '../../lib/realtime';
import { useDocumentViewState, useStoredState } from '../../lib/preferences';
import { useSession } from '../../lib/session';
import { useToast } from '../../lib/toast';
import { DiagnosticsList } from '../../components/DiagnosticsList';
import { PdfViewer, type PdfHighlight, type PdfPoint } from '../../components/PdfViewer';
import { StatusBadge } from '../../components/StatusBadge';
import { MAIN_TEXT, useCollab, useCollabText, type CollabStatus } from '../../editor/collab';
import { goToLine, LatexEditor, type EditorHandle } from '../../editor/LatexEditor';
import { Button } from '../../ui/Button';
import { Modal } from '../../ui/Modal';
import { BackIcon, PlayIcon, SidebarIcon } from '../../ui/icons';
import { ErrorState, Loading, Spinner } from '../../ui/states';
import { Tabs } from '../../ui/Tabs';
import { DetailsPanel } from './DetailsPanel';
import { FilesPanel } from './FilesPanel';
import { CommentsPanel, useComments, type CommentDraft } from './CommentsPanel';
import { encodeAnchor, resolveRange } from '../../editor/anchors';
import type { CommentActions, CommentRange } from '../../editor/comments';
import { FileTree, type OpenFile } from './FileTree';
import { useProjectFiles } from './useProjectFiles';
import { VersionsPanel } from './VersionsPanel';
import { DocumentTasksPanel } from '../tasks/DocumentTasksPanel';
import { can, docKey, useDocumentQuery, usePdf, useRender } from './useDocument';

const PANELS = ['pdf', 'comments', 'files', 'versions', 'tasks', 'details'] as const;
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

  const files = useProjectFiles(doc.id);
  const fileNames = useMemo(() => files.data?.map((f) => f.name) ?? [], [files.data]);

  // Which project file is open: the main text, a text file (edited live) or a picture/PDF.
  const [openKey, setOpenKey] = useStoredState<string>(`doc.${doc.id}.open`, 'main');
  const [treeShown, setTreeShown] = useStoredState<boolean>('editor.tree', true);
  const openFile = files.data?.find((f) => String(f.id) === openKey);
  const open: OpenFile = openFile ? openFile.id : 'main';
  const setOpen = useCallback((f: OpenFile) => setOpenKey(String(f)), [setOpenKey]);
  const textName = openFile?.editable ? fileTextName(openFile.id) : MAIN_TEXT;
  const bound = useCollabText(collab, textName);

  // Comments: highlights in the open text, a tooltip on selections, the side panel.
  const comments = useComments(doc.id);
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [activeComment, setActiveComment] = useState<number | null>(null);
  const currentFileId = openFile?.editable ? openFile.id : null;
  const textOf = useCallback(
    (fileId: number | null) =>
      collab.doc?.getText(fileId === null ? MAIN_TEXT : fileTextName(fileId)) ?? null,
    [collab.doc],
  );
  const commentRanges = useMemo<CommentRange[]>(() => {
    if (!bound) return [];
    const out: CommentRange[] = [];
    for (const c of comments.data ?? []) {
      if (c.parentId !== null || c.state !== 'open' || c.fileId !== currentFileId) continue;
      const range = resolveRange(bound.text, c.anchorStart, c.anchorEnd);
      if (range)
        out.push({ id: c.id, ...range, suggestion: c.suggestion, active: c.id === activeComment });
    }
    return out;
  }, [bound, comments.data, currentFileId, activeComment]);
  // Threads whose text was deleted meanwhile (their anchors collapse to one point).
  const detached = useMemo(() => {
    const out = new Set<number>();
    for (const c of comments.data ?? []) {
      if (c.parentId !== null || !c.quote || c.state === 'accepted' || c.state === 'rejected')
        continue;
      const text = textOf(c.fileId);
      const range = text ? resolveRange(text, c.anchorStart, c.anchorEnd) : null;
      if (!range || range.from === range.to) out.add(c.id);
    }
    return out;
  }, [comments.data, textOf]);
  const pendingComment = useRef<DocumentComment | null>(null);
  const selectCommentIn = useCallback(
    (view: EditorHandle['view'], c: DocumentComment) => {
      const text = textOf(c.fileId);
      const range = text ? resolveRange(text, c.anchorStart, c.anchorEnd) : null;
      if (!range) return;
      view.dispatch({
        selection: { anchor: range.from, head: range.to },
        scrollIntoView: true,
      });
      view.focus();
    },
    [textOf],
  );
  const pendingLine = useRef<{ line: number; select: boolean } | null>(null);
  const projectText = useCallback(() => {
    if (!collab.doc) return '';
    const texts = (files.data ?? [])
      .filter((f) => f.editable && fileTextName(f.id) !== textName)
      .map((f) => collab.doc!.getText(fileTextName(f.id)).toString());
    if (textName !== MAIN_TEXT) texts.push(collab.doc.getText(MAIN_TEXT).toString());
    return texts.join('\n');
  }, [collab.doc, files.data, textName]);
  const jumpTo = useCallback(
    (line: number, file: string | null, select = false) => {
      const target = file ? files.data?.find((f) => f.name === file && f.editable) : undefined;
      const targetKey = target ? String(target.id) : 'main';
      if (targetKey === String(open) && editor.current) {
        goToLine(editor.current.view, line, select);
      } else {
        pendingLine.current = { line, select };
        setOpenKey(targetKey);
      }
    },
    [files.data, open, setOpenKey],
  );

  const openComment = useCallback(
    (c: DocumentComment) => {
      setActiveComment(c.id);
      const targetKey = c.fileId === null ? 'main' : String(c.fileId);
      if (targetKey === String(open) && editor.current) selectCommentIn(editor.current.view, c);
      else {
        pendingComment.current = c;
        setOpenKey(targetKey);
      }
    },
    [open, selectCommentIn, setOpenKey],
  );

  // SyncTeX: from the cursor to the PDF, and from a double-click in the PDF to the source.
  const [highlight, setHighlight] = useState<PdfHighlight | null>(null);
  const showInPdf = useCallback(async () => {
    const view = editor.current?.view;
    if (!view) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    const query = new URLSearchParams({ line: String(line) });
    if (openFile) query.set('file', openFile.name);
    try {
      const { boxes } = await api.get<{ boxes: PdfBox[] }>(
        `/documents/${doc.id}/render/synctex/forward?${query.toString()}`,
      );
      if (boxes.length === 0) {
        toast.show(
          t(
            'Ovaj redak nije pronađen u PDF-u. Kompajlirajte pa pokušajte ponovno.',
            'This line is not in the PDF. Compile and try again.',
          ),
        );
        return;
      }
      setPanel('pdf');
      setHighlight({ boxes, seq: Date.now() });
    } catch (err) {
      toast.error(err);
    }
  }, [doc.id, openFile, setPanel, t, toast]);
  const openSource = useCallback(
    async (at: PdfPoint) => {
      try {
        const query = new URLSearchParams({
          page: String(at.page),
          x: at.x.toFixed(2),
          y: at.y.toFixed(2),
        });
        const { place } = await api.get<{ place: SourcePlace | null }>(
          `/documents/${doc.id}/render/synctex/inverse?${query.toString()}`,
        );
        if (!place) return;
        if (place.file && !files.data?.some((f) => f.name === place.file && f.editable)) {
          toast.show(
            t(`Izvor: ${place.file}:${place.line}`, `Source: ${place.file}:${place.line}`),
          );
          return;
        }
        jumpTo(place.line, place.file, true);
      } catch (err) {
        toast.error(err);
      }
    },
    [doc.id, files.data, jumpTo, t, toast],
  );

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

  const commentActions: CommentActions = {
    enabled: () => can(doc, 'comment'),
    create: (kind, from, to) => {
      if (!bound) return;
      setDraft({
        kind,
        fileId: currentFileId,
        quote: bound.text.toString().slice(from, to),
        anchorStart: encodeAnchor(bound.text, from, 0),
        anchorEnd: encodeAnchor(bound.text, to, -1),
      });
      setActiveComment(null);
      setPanel('comments');
    },
    select: (id) => {
      setActiveComment(id);
      setPanel('comments');
      requestAnimationFrame(() =>
        document.getElementById(`comment-${id}`)?.scrollIntoView({ block: 'nearest' }),
      );
    },
    labels: () => ({
      comment: t('Komentiraj', 'Comment'),
      suggest: t('Predloži izmjenu', 'Suggest change'),
    }),
  };
  const openThreads = (comments.data ?? []).filter(
    (c) => c.parentId === null && c.state === 'open',
  ).length;

  const r = render.data;
  const rendering = r?.state === 'queued' || r?.state === 'running';
  const readOnly =
    !can(doc, 'edit_content') || collab.status === 'gone' || collab.status === 'signed_out';

  const tabs: { key: Panel; label: string }[] = [
    { key: 'pdf', label: 'PDF' },
    {
      key: 'comments',
      label: openThreads
        ? t(`Komentari (${openThreads})`, `Comments (${openThreads})`)
        : t('Komentari', 'Comments'),
    },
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
          <div className={`editor-split${treeShown ? '' : ' editor-split--solo'}`}>
            {treeShown && (
              <FileTree
                doc={doc}
                files={files.data ?? []}
                active={open}
                onOpen={setOpen}
                peers={collab.peers}
                diagnostics={r?.diagnostics ?? []}
                onHide={() => setTreeShown(false)}
              />
            )}
            <div className="editor-split__main">
              <div className="editor-tabbar">
                {!treeShown && (
                  <Button
                    size="sm"
                    icon
                    title={t('Prikaži datoteke', 'Show files')}
                    aria-label={t('Prikaži datoteke', 'Show files')}
                    onClick={() => setTreeShown(true)}
                  >
                    <SidebarIcon size={15} />
                  </Button>
                )}
                <span className="editor-tabbar__name" title={openFile?.name ?? 'main.tex'}>
                  {openFile?.name ?? 'main.tex'}
                </span>
                {!openFile && <span className="badge badge--muted">{t('glavna', 'main')}</span>}
                <span className="grow" />
                {r?.hasSynctex && (!openFile || openFile.editable) && (
                  <Button
                    size="sm"
                    onClick={() => void showInPdf()}
                    title={t(
                      'Pokaži redak s kursorom u PDF-u (Alt+Enter)',
                      'Show the cursor line in the PDF (Alt+Enter)',
                    )}
                  >
                    {t('U PDF', 'To PDF')} →
                  </Button>
                )}
              </div>
              {openFile && !openFile.editable ? (
                <FilePreview name={openFile.name} url={openFile.url} kind={openFile.kind} />
              ) : bound && collab.ready && viewState.ready ? (
                <LatexEditor
                  key={`${doc.id}:${bound.name}`}
                  label={t('LaTeX izvor', 'LaTeX source')}
                  collab={bound.extension}
                  initialText={bound.text.toString()}
                  readOnly={readOnly}
                  diagnostics={r?.diagnostics}
                  file={openFile?.name}
                  files={fileNames}
                  projectText={projectText}
                  onSave={saveNow}
                  onCompile={runCompile}
                  onSyncToPdf={() => void showInPdf()}
                  commentRanges={commentRanges}
                  commentActions={commentActions}
                  onInsertImage={readOnly ? undefined : () => setPickingImage(true)}
                  initialView={openFile ? undefined : viewState.initial}
                  onViewChange={openFile ? undefined : viewState.update}
                  onReady={(h) => {
                    editor.current = h;
                    if (h && pendingComment.current) {
                      selectCommentIn(h.view, pendingComment.current);
                      pendingComment.current = null;
                    }
                    if (h && pendingLine.current !== null) {
                      goToLine(h.view, pendingLine.current.line, pendingLine.current.select);
                      pendingLine.current = null;
                    }
                  }}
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
            </div>
          </div>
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
            onSelect={jumpTo}
            canOpen={(file) =>
              file === null || !!files.data?.some((f) => f.name === file && f.editable)
            }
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
                <PdfViewer
                  blob={r?.hasPdf ? (pdf.data ?? null) : null}
                  title={t('Pregled PDF-a', 'PDF preview')}
                  highlight={highlight}
                  onPointDoubleClick={r?.hasSynctex ? (at) => void openSource(at) : undefined}
                  downloadName={`${doc.title}.pdf`}
                />
              ))}
            {panel === 'comments' && (
              <CommentsPanel
                doc={doc}
                comments={comments.data ?? []}
                files={files.data ?? []}
                draft={draft}
                onDraftDone={() => setDraft(null)}
                activeId={activeComment}
                onSelect={openComment}
                detached={detached}
              />
            )}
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

/** A picture or PDF of the project, shown where the editor is. */
function FilePreview({ name, url, kind }: { name: string; url: string; kind: string }) {
  const { t } = useI18n();
  return (
    <div className="file-preview">
      {kind === 'image' ? (
        <img src={url} alt={name} />
      ) : kind === 'pdf' ? (
        <iframe className="pdf-frame" src={url} title={name} />
      ) : (
        <p className="muted">
          {t('Ova se datoteka ne uređuje ovdje.', 'This file is not edited here.')}{' '}
          <a href={url} target="_blank" rel="noreferrer">
            {t('Preuzmi', 'Download')}
          </a>
        </p>
      )}
    </div>
  );
}
