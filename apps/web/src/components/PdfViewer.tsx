import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { PdfBox } from '@poligon/shared';
import { useI18n } from '../lib/i18n';
import { loadPdfJs } from '../lib/pdfjs';
import { useStoredState } from '../lib/preferences';
import { DownloadIcon } from '../ui/icons';
import { Spinner } from '../ui/states';

export type PdfPoint = { page: number; x: number; y: number };
export type PdfHighlight = { boxes: PdfBox[]; seq: number };

type Props = {
  blob: Blob | null;
  title: string;
  /** Double-click on a page, in PDF points from the page's top-left corner (inverse search). */
  onPointDoubleClick?: (at: PdfPoint) => void;
  /** Boxes to point at (forward search); each new `seq` scrolls to them and flashes them. */
  highlight?: PdfHighlight | null;
  downloadName?: string;
  /** Shown when there is no PDF yet. */
  emptyText?: string;
};

const PAD = 16;
const GAP = 12;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/**
 * The PDF drawn with pdf.js: pages are rendered when they come into view, text can be selected,
 * and the position is kept when a new PDF replaces the old one, so recompiling does not jump.
 */
export function PdfViewer({
  blob,
  title,
  onPointDoubleClick,
  highlight,
  downloadName,
  emptyText,
}: Props) {
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useStoredState<string>('pdf.zoom', 'fit');
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  const [url, setUrl] = useState<string | null>(null);
  /** Loading tasks of documents still in use; destroying a task frees its document. */
  const tasks = useRef(new Map<PDFDocumentProxy, PDFDocumentLoadingTask>());

  // Load each new PDF; the previous one stays on screen until the new one is ready.
  useEffect(() => {
    if (!blob) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDoc(null);
      setSizes([]);
      return;
    }
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    let task: PDFDocumentLoadingTask | null = null;
    setLoading(true);
    void (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const data = new Uint8Array(await blob.arrayBuffer());
        task = pdfjs.getDocument({ data });
        loaded = await task.promise;
        tasks.current.set(loaded, task);
        const next: { width: number; height: number }[] = [];
        for (let i = 1; i <= loaded.numPages; i++) {
          const vp = (await loaded.getPage(i)).getViewport({ scale: 1 });
          next.push({ width: vp.width, height: vp.height });
        }
        if (cancelled) return;
        setSizes(next);
        setDoc(loaded);
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      // The document is destroyed once a newer one has replaced it (below), or now if unused.
      if (!loaded) void task?.destroy();
    };
  }, [blob]);

  useEffect(() => {
    const all = tasks.current;
    return () => {
      all.forEach((task) => void task.destroy());
      all.clear();
    };
  }, []);

  // Keep the last two documents alive: the visible one and the one being replaced.
  useEffect(() => {
    if (!doc) return;
    const all = tasks.current;
    const old = [...all.keys()].filter((d) => d !== doc);
    // Give the pages a moment to draw the new document before the old one goes.
    const timer = setTimeout(() => {
      for (const d of old) {
        void all.get(d)?.destroy();
        all.delete(d);
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [doc]);

  useEffect(() => {
    if (!blob) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [blob]);

  const maxWidth = useMemo(() => Math.max(1, ...sizes.map((s) => s.width)), [sizes]);
  const scale =
    zoom === 'fit' ? Math.max(0.25, Math.min(4, (width - PAD * 2) / maxWidth)) : Number(zoom) || 1;

  const tops = useMemo(() => {
    const out: number[] = [];
    let y = PAD;
    for (const s of sizes) {
      out.push(y);
      y += s.height * scale + GAP;
    }
    return out;
  }, [sizes, scale]);

  // Zooming keeps the same spot of the document in view.
  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    const el = scroller.current;
    const old = lastScale.current;
    lastScale.current = scale;
    if (!el || old === scale) return;
    el.scrollTop = (el.scrollTop - PAD) * (scale / old) + PAD;
  }, [scale]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el || tops.length === 0) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let current = 1;
    tops.forEach((top, i) => {
      if (top <= mid) current = i + 1;
    });
    setPage(current);
  }, [tops]);

  const goToPage = (n: number) => {
    const el = scroller.current;
    const top = tops[n - 1];
    if (el && top !== undefined) el.scrollTo({ top: top - PAD / 2 });
  };

  // Forward search: bring the first box into view, a third from the top.
  useEffect(() => {
    const box = highlight?.boxes[0];
    const el = scroller.current;
    if (!box || !el) return;
    const top = tops[box.page - 1];
    if (top === undefined) return;
    el.scrollTo({ top: top + box.y * scale - el.clientHeight / 3, behavior: 'smooth' });
    // Only a new search scrolls, not a zoom or a new PDF.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight?.seq]);

  const zoomStep = (dir: 1 | -1) => {
    const next =
      dir > 0
        ? ZOOMS.find((z) => z > scale + 0.01)
        : [...ZOOMS].reverse().find((z) => z < scale - 0.01);
    if (next) setZoom(String(next));
  };

  // Ctrl/Cmd + wheel zooms the PDF instead of the page.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const current = lastScale.current;
      const next = Math.max(0.25, Math.min(4, current * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
      setZoom(String(Math.round(next * 100) / 100));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setZoom, blob]);

  if (!blob) {
    return (
      <div className="pdf-empty muted">
        {emptyText ??
          t('PDF će se prikazati nakon kompajliranja.', 'The PDF appears here after compiling.')}
      </div>
    );
  }

  return (
    <div className="pdfv">
      <div className="pdfv__bar">
        <button
          className="btn btn--sm btn--ghost btn--icon"
          onClick={() => zoomStep(-1)}
          aria-label={t('Smanji', 'Zoom out')}
          title={t('Smanji (Ctrl + kotačić)', 'Zoom out (Ctrl + wheel)')}
        >
          −
        </button>
        <select
          className="select select--inline select--sm"
          aria-label={t('Veličina', 'Zoom')}
          value={zoom === 'fit' ? 'fit' : ZOOMS.includes(Number(zoom)) ? zoom : 'custom'}
          onChange={(e) => setZoom(e.target.value)}
        >
          <option value="fit">{t('Širina', 'Fit width')}</option>
          {!ZOOMS.includes(Number(zoom)) && zoom !== 'fit' && (
            <option value="custom">{Math.round(scale * 100)} %</option>
          )}
          {ZOOMS.map((z) => (
            <option key={z} value={String(z)}>
              {Math.round(z * 100)} %
            </option>
          ))}
        </select>
        <button
          className="btn btn--sm btn--ghost btn--icon"
          onClick={() => zoomStep(1)}
          aria-label={t('Povećaj', 'Zoom in')}
          title={t('Povećaj (Ctrl + kotačić)', 'Zoom in (Ctrl + wheel)')}
        >
          +
        </button>
        <span className="pdfv__pages small">
          <input
            className="input input--sm pdfv__page"
            type="number"
            min={1}
            max={sizes.length || 1}
            value={page}
            aria-label={t('Stranica', 'Page')}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (n >= 1 && n <= sizes.length) {
                setPage(n);
                goToPage(n);
              }
            }}
          />
          <span className="muted">/ {sizes.length || '…'}</span>
        </span>
        {loading && <Spinner small />}
        <span className="grow" />
        {onPointDoubleClick && (
          <span className="muted small pdfv__hint">
            {t('Dvoklik na tekst otvara izvor', 'Double-click text to open its source')}
          </span>
        )}
        {url && (
          <a
            className="btn btn--sm btn--ghost btn--icon"
            href={url}
            download={downloadName ?? 'dokument.pdf'}
            title={t('Preuzmi PDF', 'Download PDF')}
            aria-label={t('Preuzmi PDF', 'Download PDF')}
          >
            <DownloadIcon size={15} />
          </a>
        )}
      </div>
      <div className="pdfv__scroll" ref={scroller} onScroll={onScroll} aria-label={title}>
        {error && !doc && (
          <div className="alert">
            {t('PDF se ne može prikazati', 'Cannot show the PDF')}: {error}
          </div>
        )}
        {doc && width > 0 && (
          <div className="pdfv__pages-wrap" style={{ paddingTop: PAD, paddingBottom: PAD }}>
            {sizes.map((size, i) => (
              <PdfPage
                key={i}
                doc={doc}
                number={i + 1}
                scale={scale}
                width={size.width}
                height={size.height}
                root={scroller}
                boxes={highlight?.boxes.filter((b) => b.page === i + 1) ?? []}
                highlightSeq={highlight?.seq ?? 0}
                onDoubleClick={onPointDoubleClick}
              />
            ))}
          </div>
        )}
        {!doc && !error && (
          <div className="state">
            <Spinner />
          </div>
        )}
      </div>
    </div>
  );
}

function PdfPage({
  doc,
  number,
  scale,
  width,
  height,
  root,
  boxes,
  highlightSeq,
  onDoubleClick,
}: {
  doc: PDFDocumentProxy;
  number: number;
  scale: number;
  width: number;
  height: number;
  root: React.RefObject<HTMLDivElement | null>;
  boxes: PdfBox[];
  highlightSeq: number;
  onDoubleClick?: (at: PdfPoint) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const textHost = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      root: root.current,
      rootMargin: '800px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!visible) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const pdfjs = await loadPdfJs();
        const p = await doc.getPage(number);
        if (cancelled) return;
        const viewport = p.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        // Draw into a fresh canvas and swap it in, so the old page stays until the new is ready.
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        task = p.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await task.promise;
        if (cancelled) return;
        canvasHost.current?.replaceChildren(canvas);

        const text = textHost.current;
        if (text) {
          text.replaceChildren();
          text.style.setProperty('--total-scale-factor', String(scale));
          const layer = new pdfjs.TextLayer({
            textContentSource: p.streamTextContent(),
            container: text,
            viewport,
          });
          await layer.render();
        }
      } catch {
        // Cancelled renders (zoom, new PDF) end up here; the next effect draws again.
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number, scale, visible]);

  return (
    <div
      ref={host}
      className="pdfv__page-box"
      style={{ width: width * scale, height: height * scale }}
      data-page={number}
      onDoubleClick={(e) => {
        if (!onDoubleClick || !host.current) return;
        const rect = host.current.getBoundingClientRect();
        onDoubleClick({
          page: number,
          x: (e.clientX - rect.left) / scale,
          y: (e.clientY - rect.top) / scale,
        });
      }}
    >
      <div className="pdfv__canvas" ref={canvasHost} />
      <div className="textLayer" ref={textHost} />
      {boxes.map((b, i) => (
        <div
          key={`${highlightSeq}:${i}`}
          className="pdfv__hl"
          style={{
            left: b.x * scale - 2,
            top: b.y * scale - 2,
            width: b.width * scale + 4,
            height: b.height * scale + 4,
          }}
        />
      ))}
    </div>
  );
}
