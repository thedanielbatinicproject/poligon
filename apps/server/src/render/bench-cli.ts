/**
 * Measure compile times on this server, with the same sandbox and settings as the service.
 * Reads one document (and its files) and compiles it in temporary directories; changes nothing.
 *
 *   node --env-file=.env dist/render/bench-cli.js [documentId]
 *
 * Without an id it takes the most recently compiled document.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { asc, desc, eq } from 'drizzle-orm';
import type { TexEngine } from '@poligon/shared';
import { loadConfig } from '../config/env.js';
import { createDatabase } from '../db/client.js';
import { documentRenders, documents, files } from '../db/schema.js';
import { JOB_NAME } from '../modules/render/render.service.js';
import { FileStorage } from '../storage/storage.js';
import { LocalTexRunner } from './tex-runner.js';

const ENGINES: TexEngine[] = ['pdflatex', 'xelatex', 'lualatex'];
const REPEATS = 3;
const HELLO = '\\documentclass{article}\\begin{document}Hello\\end{document}\n';

type CpuTimes = { busy: number; steal: number; iowait: number; total: number };

/** Totals from /proc/stat: how busy the machine was, and how much the hypervisor took (steal). */
async function cpuTimes(): Promise<CpuTimes | null> {
  const stat = await fs.readFile('/proc/stat', 'utf8').catch(() => null);
  const f = stat?.split('\n')[0]?.trim().split(/\s+/).slice(1).map(Number);
  if (!f || f.length < 8) return null;
  const [user, nice, system, , iowait, irq, softirq, steal] = f as number[];
  const total = f.slice(0, 8).reduce((a, b) => a + b, 0);
  return { busy: user! + nice! + system! + irq! + softirq!, steal: steal!, iowait: iowait!, total };
}

function cpuReport(a: CpuTimes | null, b: CpuTimes | null): string {
  if (!a || !b) return 'nepoznato';
  const total = b.total - a.total || 1;
  const pct = (x: number) => `${Math.round((x / total) * 100)} %`;
  return `zauzeto ${pct(b.busy - a.busy)}, steal ${pct(b.steal - a.steal)}, čekanje diska ${pct(b.iowait - a.iowait)} (svih ${os.cpus().length} CPU zajedno)`;
}

type Input = { tex: string; files: { name: string; data: Buffer }[] };
type Run = { ms: number; passes: number; ok: boolean; reasons: string[] };

const range = (runs: Run[]) => {
  const ms = runs.map((r) => r.ms);
  return `${seconds(median(ms))} (${(Math.min(...ms) / 1000).toFixed(1)}–${(Math.max(...ms) / 1000).toFixed(1)})`;
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const load = () =>
  os
    .loadavg()
    .map((l) => l.toFixed(2))
    .join(' / ');

async function main(): Promise<void> {
  const config = loadConfig();
  const runner = new LocalTexRunner(config.render);
  const storage = new FileStorage(config.storageDir);
  const database = createDatabase(config.databaseUrl);

  let input: Input;
  let title: string;
  try {
    const wanted = process.argv[2] ? Number(process.argv[2]) : null;
    const [latest] = wanted
      ? [{ documentId: wanted }]
      : await database.db
          .select({ documentId: documentRenders.documentId })
          .from(documentRenders)
          .orderBy(desc(documentRenders.finishedAt))
          .limit(1);
    if (!latest) throw new Error('Nijedan dokument još nije kompajliran; navedi ID dokumenta.');
    const [doc] = await database.db
      .select({ title: documents.title, latexContent: documents.latexContent })
      .from(documents)
      .where(eq(documents.id, latest.documentId));
    if (!doc) throw new Error(`Dokument ${latest.documentId} ne postoji.`);
    const rows = await database.db
      .select({ name: files.originalName, key: files.storageKey })
      .from(files)
      .where(eq(files.documentId, latest.documentId))
      .orderBy(asc(files.originalName));
    title = `${latest.documentId} "${doc.title}"`;
    input = {
      tex: doc.latexContent,
      files: await Promise.all(
        rows
          .filter((r) => !r.name.startsWith(`${JOB_NAME}.`))
          .map(async (r) => ({ name: r.name, data: await storage.read(r.key) })),
      ),
    };
  } finally {
    await database.close();
  }

  console.log(`Dokument: ${title}, ${input.tex.length} znakova, ${input.files.length} datoteka`);
  console.log(
    `Server: ${os.cpus().length} CPU (${os.cpus()[0]?.model ?? '?'}), opterećenje ${load()}`,
  );
  console.log(`Sandbox: ${runner.description}`);

  const f0 = performance.now();
  const fontCache = await runner.prepareFontCache();
  const fontMs = performance.now() - f0;
  console.log(
    fontCache
      ? `Cache fontova za LuaLaTeX: spreman${fontMs > 2000 ? ` (izgrađen sad, ${seconds(fontMs)})` : ''}`
      : 'Cache fontova za LuaLaTeX: NIJE IZGRAĐEN',
  );
  console.log('');

  if (config.render.sandbox !== 'docker') {
    console.log('Dijelovi pokretanja (medijan od 3):');
    for (const [label, argv] of diagnostics(runner)) {
      const times: number[] = [];
      let note = '';
      for (let i = 0; i < 3; i++) {
        const r = await isolated(runner, argv);
        times.push(r.ms);
        if (r.exitCode !== 0)
          note = ` (izlaz ${r.exitCode}: ${r.output.trim().split('\n').pop() ?? ''})`;
      }
      console.log(`  ${label.padEnd(34)} ${Math.round(median(times))} ms${note}`);
    }
    console.log('');
  }

  const cpuBefore = await cpuTimes();
  const reasons = new Map<string, Set<string>>();
  const rows: string[][] = [
    [
      'pogon',
      'prazan dok.',
      'preambula/prolaz',
      'od nule',
      'prolazi',
      'ponovno',
      'prolazi',
      'uspjeh',
    ],
  ];
  for (const engine of ENGINES) {
    const hello = await compile(runner, engine, { tex: HELLO, files: [] }, null);
    // The preamble alone (packages, fonts): what a compile costs before any text.
    const begin = input.tex.indexOf('\\begin{document}');
    // Second of two runs, with the first one's auxiliary files, like "ponovno".
    let preamble: Awaited<ReturnType<typeof compile>> | null = null;
    if (begin >= 0) {
      const only = {
        ...input,
        tex: `${input.tex.slice(0, begin)}\\begin{document}\\end{document}\n`,
      };
      const first = await compile(runner, engine, only, null);
      preamble = await compile(runner, engine, only, first.kept);
    }
    const fresh: Run[] = [];
    const again: Run[] = [];
    let kept: Map<string, Buffer> | null = null;
    for (let i = 0; i < REPEATS; i++) {
      const r = await compile(runner, engine, input, null);
      fresh.push(r.run);
      kept = r.kept;
    }
    // On the server, fonts a document needed are added to the cache after its first compile.
    await runner.fontsLearned();
    for (let i = 0; i < REPEATS; i++) {
      // A small edit, like typing a sentence: the text changes, the structure does not.
      const edited = { ...input, tex: `${input.tex}\n% izmjena ${i}\n` };
      const r = await compile(runner, engine, edited, kept);
      again.push(r.run);
      kept = r.kept;
    }
    const all = [...fresh, ...again];
    for (const r of again)
      for (const x of r.reasons)
        (reasons.get(engine) ?? reasons.set(engine, new Set()).get(engine)!).add(x);
    rows.push([
      engine,
      seconds(hello.run.ms),
      preamble ? seconds(preamble.run.ms / Math.max(1, preamble.run.passes)) : '–',
      range(fresh),
      String(median(fresh.map((r) => r.passes))),
      range(again),
      String(median(again.map((r) => r.passes))),
      `${all.filter((r) => r.ok).length}/${all.length}`,
    ]);
  }

  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)));
  for (const r of rows) console.log(r.map((cell, c) => cell.padEnd(widths[c]!)).join('  '));
  console.log('');
  console.log(`"od nule" i "ponovno": medijan od ${REPEATS} kompajliranja (najbrže–najsporije).`);
  console.log(`CPU za vrijeme mjerenja: ${cpuReport(cpuBefore, await cpuTimes())}`);
  console.log(
    `Memorija: slobodno ${Math.round(os.freemem() / 2 ** 20)} od ${Math.round(os.totalmem() / 2 ** 20)} MB`,
  );
  for (const [engine, files] of reasons) {
    const named: string[] = [];
    for (const f of [...files].slice(0, 12)) {
      const inCache =
        fontCache && f.startsWith('.texmf-var/')
          ? await fs.access(path.join(fontCache, f.slice('.texmf-var/'.length))).then(
              () => ' (ima u cacheu)',
              () => ' (nema u cacheu)',
            )
          : '';
      named.push(f + inCache);
    }
    if (named.length) console.log(`Zašto ${engine} ponavlja prolaz: ${named.join(', ')}`);
  }
  console.log(`Opterećenje nakon mjerenja: ${load()}`);
}

/** One compile in a fresh directory, optionally with the previous run's auxiliary files. */
async function compile(
  runner: LocalTexRunner,
  engine: TexEngine,
  input: Input,
  kept: Map<string, Buffer> | null,
): Promise<{ run: Run; kept: Map<string, Buffer> }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poligon-bench-'));
  try {
    for (const [name, data] of kept ?? []) await fs.writeFile(path.join(dir, name), data);
    for (const f of input.files) await fs.writeFile(path.join(dir, f.name), f.data);
    await fs.writeFile(path.join(dir, `${JOB_NAME}.tex`), input.tex, 'utf8');
    const start = performance.now();
    const result = await runner.run({
      workDir: dir,
      jobName: JOB_NAME,
      engine,
      timeoutMs: 180_000,
    });
    const ms = performance.now() - start;
    const reasons = changedFiles(result.output);
    const passes = (result.output.match(/Run number \d+ of rule '[^']*latex'/g) ?? []).length;
    const ok =
      result.exitCode === 0 &&
      (await fs.access(path.join(dir, `${JOB_NAME}.pdf`)).then(
        () => true,
        () => false,
      ));
    const inputs = new Set([...input.files.map((f) => f.name), `${JOB_NAME}.tex`]);
    const next = new Map<string, Buffer>();
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (!e.isFile() || inputs.has(e.name) || /\.(pdf|log)$/.test(e.name)) continue;
      next.set(e.name, await fs.readFile(path.join(dir, e.name)));
    }
    return { run: { ms, passes, ok, reasons }, kept: ok ? next : new Map() };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Files latexmk names as changed before a rerun of the TeX engine. */
function changedFiles(output: string): string[] {
  const lines = output.split('\n');
  const out: string[] = [];
  let runs = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^Run number \d+ of rule '[^']*latex'/.test(lines[i]!)) runs++;
    if (runs >= 1 && lines[i]!.startsWith('Changed files or newly in use/created:')) {
      for (let j = i + 1; j < lines.length && /^ {2}\S/.test(lines[j]!); j++) {
        out.push(lines[j]!.trim());
      }
    }
  }
  return out;
}

/** What a compile is made of, each step on its own, in the same sandbox. */
function diagnostics(runner: LocalTexRunner): [string, string[]][] {
  const hello = 'hello.tex';
  return [
    ['sandbox (prazna naredba)', ['true']],
    ['latexmk -v (Perl)', [runner.bin('latexmk'), '-v']],
    ['kpsewhich article.cls', [runner.bin('kpsewhich'), 'article.cls']],
    ['fc-match (fontconfig)', ['fc-match', 'Latin Modern Roman']],
    ['pdflatex hello, bez latexmk', [runner.bin('pdflatex'), '-interaction=batchmode', hello]],
    ['xelatex hello, bez latexmk', [runner.bin('xelatex'), '-interaction=batchmode', hello]],
    ['lualatex hello, bez latexmk', [runner.bin('lualatex'), '-interaction=batchmode', hello]],
  ];
}

async function isolated(runner: LocalTexRunner, argv: string[]) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poligon-bench-'));
  try {
    await fs.writeFile(path.join(dir, 'hello.tex'), HELLO);
    if (argv[0]?.endsWith('lualatex')) await runner.copyFontCache(dir);
    const start = performance.now();
    const r = await runner.runIsolated(dir, argv, 120_000);
    return { ...r, ms: performance.now() - start };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
