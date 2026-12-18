import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type {
  Diagnostic,
  PlaygroundCompileError,
  PlaygroundQuota,
  TexEngine,
} from '@poligon/shared';
import { PLAYGROUND_MAX_BYTES } from '@poligon/shared';
import { api, ApiRequestError, postForBlob } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useSession } from '../lib/session';
import { errorText } from '../lib/toast';
import { DiagnosticsList } from '../components/DiagnosticsList';
import { PdfViewer } from '../components/PdfViewer';
import { goToLine, LatexEditor, type EditorHandle } from '../editor/LatexEditor';
import { Button } from '../ui/Button';
import { PlayIcon, RefreshIcon } from '../ui/icons';

const STORAGE_KEY = 'poligon.playground';

const SAMPLE = String.raw`\documentclass{article}
\usepackage[utf8]{inputenc}
\usepackage[croatian]{babel}
\usepackage{amsmath}

\title{Playground}
\author{Poligon}

\begin{document}
\maketitle

\section{Uvod}
Ovo je primjer dokumenta. Promijenite tekst i pritisnite \textbf{Kompajliraj} (Ctrl+E).

\begin{equation}
  e^{i\pi} + 1 = 0
\end{equation}

\end{document}
`;

type Saved = { text: string; engine: TexEngine };

function loadSaved(): Saved {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<Saved>;
      if (typeof s.text === 'string') return { text: s.text, engine: s.engine ?? 'pdflatex' };
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return { text: SAMPLE, engine: 'pdflatex' };
}

export default function PlaygroundPage() {
  const { t } = useI18n();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [saved] = useState(loadSaved);
  const [engine, setEngine] = useState<TexEngine>(saved.engine);
  const textRef = useRef(saved.text);
  const [size, setSize] = useState(() => new TextEncoder().encode(saved.text).length);
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editor = useRef<EditorHandle | null>(null);
  const saveTimer = useRef<number>(undefined);

  const quota = useQuery({
    queryKey: ['playground', 'quota', user?.id ?? null],
    queryFn: () => api.get<PlaygroundQuota>('/playground/quota'),
  });

  // The text survives a reload or closing the tab (v2 lost it, #2).
  const persist = useCallback(
    (next: Partial<Saved>) => {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        try {
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ text: textRef.current, engine, ...next }),
          );
        } catch {
          /* storage full or blocked */
        }
      }, 400);
    },
    [engine],
  );
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const compile = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await postForBlob('/playground/compile', { content: textRef.current, engine });
      setPdf(blob);
      setDiagnostics([]);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 422) {
        const body = err.body as PlaygroundCompileError;
        setDiagnostics(body.diagnostics);
        setError(body.error.message);
      } else {
        setError(errorText(err));
      }
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: ['playground', 'quota'] });
    }
  }, [busy, engine, queryClient]);

  const reset = () => {
    if (!editor.current) return;
    const view = editor.current.view;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: SAMPLE } });
  };

  const q = quota.data;
  const exhausted = q && !q.unlimited && q.used >= q.limit;
  const tooBig = size > PLAYGROUND_MAX_BYTES;

  return (
    <main className="page page--wide playground">
      {!user && (
        <div className="alert alert--info">
          {t(
            'Playground je za isprobavanje: tekst se čuva samo u ovom pregledniku. ',
            'The Playground is for trying things out: the text is kept only in this browser. ',
          )}
          <Link to="/login">{t('Prijavite se', 'Sign in')}</Link>{' '}
          {t(
            'za dokumente sa suradnicima, verzijama i neograničenim kompajliranjem.',
            'for documents with co-authors, versions and unlimited compiling.',
          )}
        </div>
      )}
      <div className="toolbar card">
        <Button
          variant="primary"
          onClick={() => void compile()}
          loading={busy}
          disabled={!!exhausted || tooBig}
        >
          <PlayIcon size={16} /> {t('Kompajliraj', 'Compile')}
        </Button>
        <select
          className="select select--inline"
          aria-label={t('LaTeX pogon', 'LaTeX engine')}
          value={engine}
          onChange={(e) => {
            const next = e.target.value as TexEngine;
            setEngine(next);
            persist({ engine: next });
          }}
        >
          <option value="pdflatex">pdfLaTeX</option>
          <option value="xelatex">XeLaTeX</option>
          <option value="lualatex">LuaLaTeX</option>
        </select>
        <Button size="sm" onClick={reset}>
          <RefreshIcon size={14} /> {t('Primjer', 'Sample')}
        </Button>
        <span className="grow" />
        {tooBig && (
          <span className="badge badge--danger">{t('Tekst je predug', 'Text too long')}</span>
        )}
        {q && !q.unlimited && (
          <span className={`badge${exhausted ? ' badge--danger' : ''}`}>
            {t('Preostalo danas', 'Renders left today')}: {Math.max(0, q.limit - q.used)} /{' '}
            {q.limit}
          </span>
        )}
      </div>
      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}
      <div className="split">
        <section className="split__pane card card--flush">
          <LatexEditor
            label={t('LaTeX izvor', 'LaTeX source')}
            initialText={saved.text}
            diagnostics={diagnostics}
            onReady={(h) => (editor.current = h)}
            onCompile={() => void compile()}
            onChange={(text) => {
              textRef.current = text;
              setSize(new TextEncoder().encode(text).length);
              persist({});
            }}
          />
        </section>
        <section className="split__pane card card--flush">
          <PdfViewer
            blob={pdf}
            title={t('Pregled PDF-a', 'PDF preview')}
            downloadName="playground.pdf"
          />
        </section>
      </div>
      <DiagnosticsList
        items={diagnostics}
        onSelect={(line) => editor.current && goToLine(editor.current.view, line)}
      />
    </main>
  );
}
