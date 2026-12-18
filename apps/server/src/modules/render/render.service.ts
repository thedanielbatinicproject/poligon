import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Logger } from 'pino';
import type {
  CurrentUser,
  Diagnostic,
  DocumentRender,
  PdfBox,
  RenderStatus,
  SourcePlace,
  TexEngine,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documentRenders, documents, files } from '../../db/schema.js';
import { HttpError, notFound } from '../../http/errors.js';
import type { EventBus } from '../../realtime/events.js';
import { parseTexLog, summarizeFailure } from '../../render/log-parser.js';
import { SyncTex } from '../../render/synctex.js';
import type { RenderQueue } from '../../render/render-queue.js';
import type { TexRunner } from '../../render/tex-runner.js';
import type { FileStorage } from '../../storage/storage.js';
import type { DocumentsService } from '../documents/documents.service.js';

/** Root file name in the working directory; uploads with this stem are skipped. */
export const JOB_NAME = 'poligon-root';
const LOG_TAIL_BYTES = 200 * 1024;

/** Playground compiles waiting beyond this are refused rather than queued. */
const MAX_WAITING_STANDALONE = 20;

/**
 * Files TeX leaves for the next run (.aux, .toc, .fdb_latexmk, …) are kept per document and
 * engine, so a recompile usually needs one TeX pass instead of two or three. Bounded in memory.
 */
const LEFTOVER_DOCUMENTS = 64;
const LEFTOVER_FILE_BYTES = 4 * 1024 * 1024;
const LEFTOVER_TOTAL_BYTES = 16 * 1024 * 1024;

/** Parsed SyncTeX data of the most recently used PDFs. */
const SYNCTEX_CACHE = 16;

type RenderRow = typeof documentRenders.$inferSelect;
export type CompileOutcome = {
  pdf: Buffer | null;
  /** The compressed SyncTeX data written next to the PDF, if any. */
  synctex?: Buffer | null;
  error: string | null;
  diagnostics: Diagnostic[];
  log: string;
};
type Source = {
  latexContent: string;
  files: { name: string; key: string }[];
};

export type RenderDeps = {
  db: Database;
  storage: FileStorage;
  documents: DocumentsService;
  events: EventBus;
  runner: TexRunner;
  queue: RenderQueue;
  timeoutMs: number;
  logger: Logger;
};

/** Hash of everything that affects the PDF: engine, text, and the exact files. */
export function sourceHash(engine: TexEngine, source: Source): string {
  const h = createHash('sha256');
  h.update(engine).update('\0').update(source.latexContent).update('\0');
  for (const f of [...source.files].sort((a, b) => a.name.localeCompare(b.name))) {
    h.update(f.name).update('\0').update(f.key).update('\0');
  }
  return h.digest('hex');
}

export class RenderService {
  private texAvailable: boolean | null = null;
  private readonly leftovers = new Map<string, Map<string, Buffer>>();
  private lastError: string | null = null;
  private readonly synctexCache = new Map<string, SyncTex>();

  constructor(private readonly deps: RenderDeps) {}

  private get db() {
    return this.deps.db;
  }

  /** Check once at startup whether TeX can run; failed checks are retried on the next request. */
  async checkAvailability(): Promise<boolean> {
    this.texAvailable = await this.deps.runner.available().catch(() => false);
    if (!this.texAvailable) {
      this.lastError = `${this.deps.runner.description} nije dostupan`;
      this.deps.logger.warn({ runner: this.deps.runner.description }, 'TeX is not available');
    }
    return this.texAvailable;
  }

  /** Compiles interrupted by a restart would otherwise stay "running" forever. */
  async recoverInterrupted(): Promise<void> {
    await this.db
      .update(documentRenders)
      .set({
        state: 'failed',
        error: 'Kompajliranje je prekinuto ponovnim pokretanjem servera',
        finishedAt: new Date(),
      })
      .where(inArray(documentRenders.state, ['queued', 'running']));
  }

  /** Wait until every queued compile has finished. */
  idle(): Promise<void> {
    return this.deps.queue.idle();
  }

  status(): RenderStatus {
    return {
      available: this.texAvailable ?? false,
      engine: this.deps.runner.description,
      ...this.deps.queue.stats,
      lastError: this.lastError,
    };
  }

  private async loadSource(documentId: number): Promise<Source | null> {
    const [doc] = await this.db
      .select({ latexContent: documents.latexContent })
      .from(documents)
      .where(eq(documents.id, documentId));
    if (!doc) return null;
    const rows = await this.db
      .select({ name: files.originalName, key: files.storageKey })
      .from(files)
      .where(eq(files.documentId, documentId))
      .orderBy(asc(files.originalName));
    return { latexContent: doc.latexContent, files: rows };
  }

  private async row(documentId: number): Promise<RenderRow | null> {
    const [row] = await this.db
      .select()
      .from(documentRenders)
      .where(eq(documentRenders.documentId, documentId));
    return row ?? null;
  }

  private toRender(row: RenderRow, currentHash: string | null): DocumentRender {
    return {
      state: row.state,
      engine: row.engine,
      requestedAt: row.requestedAt.toISOString(),
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      durationMs: row.durationMs,
      error: row.error,
      diagnostics: (row.diagnostics as Diagnostic[]) ?? [],
      hasPdf: row.pdfStorageKey !== null,
      pdfUpToDate:
        row.pdfStorageKey !== null && currentHash !== null && row.pdfSourceHash === currentHash,
      pdfRenderedAt: row.pdfRenderedAt?.toISOString() ?? null,
      hasSynctex: row.synctexStorageKey !== null,
    };
  }

  private async publish(documentId: number): Promise<DocumentRender | null> {
    const row = await this.row(documentId);
    if (!row) return null;
    const source = await this.loadSource(documentId);
    const render = this.toRender(row, source ? sourceHash(row.engine, source) : null);
    this.deps.events.publish({ type: 'render.updated', documentId, render });
    return render;
  }

  async get(user: CurrentUser, documentId: number): Promise<DocumentRender | null> {
    await this.deps.documents.access(user, documentId);
    const row = await this.row(documentId);
    if (!row) return null;
    const source = await this.loadSource(documentId);
    return this.toRender(row, source ? sourceHash(row.engine, source) : null);
  }

  /**
   * Ask for a fresh PDF. Returns at once: the compile runs in the background and its progress
   * is published as `render.updated`. If the stored PDF already matches the text and files,
   * nothing is compiled.
   */
  async request(
    user: CurrentUser,
    documentId: number,
    engine?: TexEngine,
  ): Promise<DocumentRender> {
    await this.deps.documents.access(user, documentId, 'render');
    await this.deps.documents.flushLiveContent(documentId);
    const existing = await this.row(documentId);
    const chosen = engine ?? existing?.engine ?? 'pdflatex';
    const source = (await this.loadSource(documentId))!;
    const hash = sourceHash(chosen, source);

    const upToDate =
      existing?.state === 'succeeded' && existing.pdfSourceHash === hash && existing.pdfStorageKey;
    if (upToDate) return this.toRender(existing, hash);

    const now = new Date();
    const queued = {
      state: 'queued' as const,
      engine: chosen,
      requestedBy: user.id,
      requestedAt: now,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      error: null,
    };
    // While a compile runs its row stays "running"; the queue runs it once more afterwards.
    if (existing?.state !== 'running') {
      await this.db
        .insert(documentRenders)
        .values({ documentId, ...queued })
        .onConflictDoUpdate({ target: documentRenders.documentId, set: queued });
    }
    this.deps.queue.enqueue(`doc:${documentId}`, () => this.compile(documentId, chosen));
    return (await this.publish(documentId))!;
  }

  private async compile(documentId: number, engine: TexEngine): Promise<void> {
    const source = await this.loadSource(documentId);
    if (!source) return; // document deleted while waiting
    const hash = sourceHash(engine, source);
    const startedAt = new Date();
    await this.db
      .update(documentRenders)
      .set({ state: 'running', startedAt, engine })
      .where(eq(documentRenders.documentId, documentId));
    await this.publish(documentId);

    const outcome = await this.runTex(
      source,
      engine,
      this.deps.timeoutMs,
      `${documentId}:${engine}`,
    );
    const finishedAt = new Date();
    const durationMs = finishedAt.getTime() - startedAt.getTime();
    const common = {
      finishedAt,
      durationMs,
      diagnostics: outcome.diagnostics,
      log: outcome.log.length > LOG_TAIL_BYTES ? outcome.log.slice(-LOG_TAIL_BYTES) : outcome.log,
    };

    if (outcome.pdf) {
      const previous = await this.row(documentId);
      const key = await this.deps.storage.save(outcome.pdf, '.pdf');
      const synctexKey = outcome.synctex
        ? await this.deps.storage.save(outcome.synctex, '.gz')
        : null;
      const updated = await this.db
        .update(documentRenders)
        .set({
          ...common,
          state: 'succeeded',
          error: null,
          pdfStorageKey: key,
          pdfSourceHash: hash,
          pdfRenderedAt: finishedAt,
          synctexStorageKey: synctexKey,
        })
        .where(eq(documentRenders.documentId, documentId))
        .returning({ id: documentRenders.documentId });
      // Document gone meanwhile → drop the new PDF; otherwise drop the old one.
      if (updated.length) {
        await this.deps.storage.remove(previous?.pdfStorageKey, previous?.synctexStorageKey);
      } else {
        await this.deps.storage.remove(key, synctexKey);
      }
      this.lastError = null;
    } else {
      await this.db
        .update(documentRenders)
        .set({ ...common, state: 'failed', error: outcome.error })
        .where(eq(documentRenders.documentId, documentId));
    }
    await this.publish(documentId);
  }

  /**
   * Compile text that belongs to no document (the playground), through the same queue and
   * sandbox. Resolves when the compile has finished.
   */
  async compileStandalone(
    latexContent: string,
    engine: TexEngine,
    timeoutMs: number,
  ): Promise<CompileOutcome> {
    if (this.deps.queue.stats.queued >= MAX_WAITING_STANDALONE) {
      throw new HttpError(
        503,
        'Previše zahtjeva za kompajliranje, pokušajte uskoro',
        'render_busy',
      );
    }
    return new Promise((resolve, reject) => {
      this.deps.queue.enqueue(`standalone:${randomUUID()}`, () =>
        this.runTex({ latexContent, files: [] }, engine, timeoutMs).then(resolve, reject),
      );
    });
  }

  private async runTex(
    source: Source,
    engine: TexEngine,
    timeoutMs = this.deps.timeoutMs,
    leftoversKey?: string,
  ): Promise<CompileOutcome> {
    if (this.texAvailable === false && !(await this.checkAvailability())) {
      return {
        pdf: null,
        error: 'LaTeX trenutno nije dostupan na serveru',
        diagnostics: [],
        log: '',
      };
    }
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'poligon-render-'));
    try {
      // Earlier runs' auxiliary files first; the document's own files then win any name clash.
      const kept = leftoversKey ? this.leftovers.get(leftoversKey) : undefined;
      for (const [name, data] of kept ?? []) await fs.writeFile(path.join(workDir, name), data);
      const skipped: Diagnostic[] = [];
      for (const file of source.files) {
        if (file.name.startsWith(`${JOB_NAME}.`)) {
          skipped.push({
            severity: 'warning',
            file: file.name,
            line: null,
            message: 'Datoteka je preskočena jer joj je naziv rezerviran',
          });
          continue;
        }
        // Names are sanitized paths ("poglavlja/uvod.tex"); never outside the working directory.
        const target = path.resolve(workDir, file.name);
        if (!target.startsWith(`${workDir}${path.sep}`)) continue;
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, await this.deps.storage.read(file.key));
      }
      await fs.writeFile(path.join(workDir, `${JOB_NAME}.tex`), source.latexContent, 'utf8');

      const result = await this.deps.runner.run({
        workDir,
        jobName: JOB_NAME,
        engine,
        timeoutMs,
      });
      const log = await fs
        .readFile(path.join(workDir, `${JOB_NAME}.log`), 'utf8')
        .catch(() => result.output);
      const diagnostics = [
        ...parseTexLog(log).map((d) => (d.file === `${JOB_NAME}.tex` ? { ...d, file: null } : d)),
        ...skipped,
      ];
      if (result.timedOut) {
        return {
          pdf: null,
          error: `Kompajliranje je prekinuto nakon ${Math.round(timeoutMs / 1000)} s`,
          diagnostics,
          log,
        };
      }
      const pdf =
        result.exitCode === 0
          ? await fs.readFile(path.join(workDir, `${JOB_NAME}.pdf`)).catch(() => null)
          : null;
      if (pdf && pdf.subarray(0, 5).toString('latin1') === '%PDF-') {
        if (leftoversKey) await this.keepLeftovers(leftoversKey, workDir, source);
        const synctex = await fs
          .readFile(path.join(workDir, `${JOB_NAME}.synctex.gz`))
          .catch(() => null);
        return { pdf, synctex, error: null, diagnostics, log };
      }
      // A failed run can leave a broken .aux that would fail the next one too.
      if (leftoversKey) this.leftovers.delete(leftoversKey);
      return {
        pdf: null,
        error: summarizeFailure(diagnostics, 'Kompajliranje nije uspjelo'),
        diagnostics,
        log,
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.deps.logger.error({ err }, 'render failed to run');
      return { pdf: null, error: 'Greška pri pokretanju LaTeX-a', diagnostics: [], log: '' };
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  }

  /** Forget every kept auxiliary file (tests reuse document ids after emptying the tables). */
  forgetLeftovers(): void {
    this.leftovers.clear();
  }

  private async keepLeftovers(key: string, workDir: string, source: Source): Promise<void> {
    const inputs = new Set([
      ...source.files.map((f) => f.name),
      `${JOB_NAME}.tex`,
      `${JOB_NAME}.pdf`,
      `${JOB_NAME}.log`,
      `${JOB_NAME}.synctex.gz`,
    ]);
    const files = new Map<string, Buffer>();
    let total = 0;
    for (const entry of await fs.readdir(workDir, { withFileTypes: true })) {
      if (!entry.isFile() || inputs.has(entry.name)) continue;
      const data = await fs.readFile(path.join(workDir, entry.name));
      if (data.length > LEFTOVER_FILE_BYTES || total + data.length > LEFTOVER_TOTAL_BYTES) continue;
      total += data.length;
      files.set(entry.name, data);
    }
    this.leftovers.delete(key); // re-insert as the most recent
    this.leftovers.set(key, files);
    while (this.leftovers.size > LEFTOVER_DOCUMENTS) {
      this.leftovers.delete(this.leftovers.keys().next().value!);
    }
  }

  async log(user: CurrentUser, documentId: number): Promise<string> {
    await this.deps.documents.access(user, documentId);
    const row = await this.row(documentId);
    if (!row?.log) throw notFound('Log nije dostupan');
    return row.log;
  }

  async openPdf(user: CurrentUser, documentId: number) {
    await this.deps.documents.access(user, documentId);
    return this.openLatestPdf(documentId);
  }

  /** The PDF behind a public share link, for anyone who has the link. */
  async openSharedPdf(token: string) {
    const doc = await this.deps.documents.sharedDocument(token);
    if (!doc) throw notFound('Link nije valjan ili je isključen');
    return { ...(await this.openLatestPdf(doc.id)), title: doc.title };
  }

  private async openLatestPdf(documentId: number) {
    const row = await this.row(documentId);
    const key = row?.pdfStorageKey;
    if (!key || !(await this.deps.storage.exists(key))) throw notFound('PDF još nije napravljen');
    return { stream: this.deps.storage.stream(key), renderedAt: row.pdfRenderedAt };
  }

  private async synctex(user: CurrentUser, documentId: number): Promise<SyncTex | null> {
    await this.deps.documents.access(user, documentId);
    const key = (await this.row(documentId))?.synctexStorageKey;
    if (!key) return null;
    let parsed = this.synctexCache.get(key);
    if (!parsed) {
      const data = await this.deps.storage.read(key).catch(() => null);
      if (!data) return null;
      try {
        parsed = SyncTex.fromGzip(data);
      } catch (err) {
        this.deps.logger.warn({ err, documentId }, 'unreadable synctex data');
        return null;
      }
      this.synctexCache.set(key, parsed);
      while (this.synctexCache.size > SYNCTEX_CACHE) {
        this.synctexCache.delete(this.synctexCache.keys().next().value!);
      }
    }
    return parsed;
  }

  /** Where a source line is in the latest PDF (empty if unknown). */
  async syncForward(user: CurrentUser, documentId: number, place: SourcePlace): Promise<PdfBox[]> {
    return (await this.synctex(user, documentId))?.forward(place) ?? [];
  }

  /** The source line behind a point of the latest PDF. */
  async syncInverse(
    user: CurrentUser,
    documentId: number,
    at: { page: number; x: number; y: number },
  ): Promise<SourcePlace | null> {
    return (await this.synctex(user, documentId))?.inverse(at.page, at.x, at.y) ?? null;
  }

  /** The current PDF, only if it matches the current text and files (for saving a version). */
  async upToDatePdf(user: CurrentUser, documentId: number): Promise<Buffer> {
    await this.deps.documents.access(user, documentId, 'create_version');
    await this.deps.documents.flushLiveContent(documentId);
    const row = await this.row(documentId);
    const source = await this.loadSource(documentId);
    if (!row?.pdfStorageKey || !source || row.pdfSourceHash !== sourceHash(row.engine, source)) {
      throw new HttpError(
        409,
        'PDF ne odgovara trenutnom tekstu; prvo ga kompajlirajte',
        'pdf_outdated',
      );
    }
    return this.deps.storage.read(row.pdfStorageKey);
  }
}
