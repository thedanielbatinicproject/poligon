import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { TexEngine } from '@poligon/shared';
import type { RenderConfig } from '../config/env.js';

export type TexRunResult = {
  exitCode: number | null;
  timedOut: boolean;
  /** stdout + stderr, capped. */
  output: string;
};

export type TexRunOptions = {
  workDir: string;
  /** Root file name without extension, e.g. "poligon-root". */
  jobName: string;
  engine: TexEngine;
  timeoutMs: number;
};

export interface TexRunner {
  /** Can TeX be run at all (binaries present, docker reachable)? */
  available(): Promise<boolean>;
  run(options: TexRunOptions): Promise<TexRunResult>;
  readonly description: string;
}

const OUTPUT_CAP = 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024 * 1024;

const ENGINE_FLAGS: Record<TexEngine, { mode: string; option: string; binary: string }> = {
  pdflatex: { mode: '-pdf', option: '-pdflatex', binary: 'pdflatex' },
  xelatex: { mode: '-pdfxe', option: '-xelatex', binary: 'xelatex' },
  lualatex: { mode: '-pdflua', option: '-lualatex', binary: 'lualatex' },
};

/**
 * Environment for TeX. kpathsea reads these variables before texmf.cnf, so they win over the
 * system configuration: no shell escape, no writing outside the working directory (paranoid
 * mode), unwrapped log lines for the parser.
 *
 * Reading: LuaTeX since TeX Live 2024 applies openin_any to Lua's io.open too, and luaotfload
 * opens its data files by absolute path, so paranoid reading breaks LuaLaTeX. Inside bwrap or
 * docker only the system libraries, TeX Live and the working directory exist, so reading any
 * path (dot files still refused) exposes nothing; without such isolation reading stays paranoid.
 */
export function texEnvironment(
  workDir: string,
  binDir: string | null,
  isolated = false,
): Record<string, string> {
  return {
    PATH: [binDir, '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(':'),
    HOME: workDir,
    LANG: 'C.UTF-8',
    TEXMFOUTPUT: workDir,
    TEXMFVAR: path.join(workDir, '.texmf-var'),
    // luaotfload writes its caches to the first writable entry here; never the system's.
    TEXMFCACHE: path.join(workDir, '.texmf-var'),
    openin_any: isolated ? 'r' : 'p',
    openout_any: 'p',
    shell_escape: 'f',
    max_print_line: '10000',
    error_line: '254',
    half_error_line: '238',
  };
}

/** latexmk with every rc file ignored (an rc file is Perl code) and shell escape off. */
export function latexmkArgs(engine: TexEngine, jobName: string): string[] {
  const e = ENGINE_FLAGS[engine];
  const tex = `${e.binary} -no-shell-escape -interaction=nonstopmode -halt-on-error -file-line-error %O %S`;
  return ['-norc', e.mode, `${e.option}=${tex}`, '-interaction=nonstopmode', `${jobName}.tex`];
}

/**
 * Runs latexmk on this machine, optionally inside a docker container (no network, read-only
 * root, TeX Live mounted read-only, memory/CPU/process limits) or under prlimit.
 */
export class LocalTexRunner implements TexRunner {
  private fontCache: Promise<string | null> | null = null;
  private fontCacheReady: string | null = null;

  constructor(private readonly config: RenderConfig) {}

  /**
   * LuaLaTeX looks for its font names database only in its writable cache, which is the fresh
   * working directory of each compile, so it rescanned every font in TeX Live each time
   * (minutes on a full installation). The database is built once here, by the server itself,
   * outside the sandbox and without any user document, and each compile gets its own copy:
   * a shared writable cache would let one document plant Lua code for the next.
   */
  prepareFontCache(): Promise<string | null> {
    this.fontCache ??= this.buildFontCache()
      .catch(() => null)
      .then((dir) => (this.fontCacheReady = dir));
    return this.fontCache;
  }

  private async buildFontCache(): Promise<string | null> {
    const root = this.config.fontCacheDir;
    if (!root) return null;
    const ready = path.join(root, FONT_CACHE_VERSION);
    if (await exists(path.join(ready, FONT_NAMES_DIR))) return ready;
    const building = path.join(root, `building-${process.pid}`);
    await fs.rm(building, { recursive: true, force: true });
    await fs.mkdir(building, { recursive: true });
    const env = {
      PATH: texEnvironment(building, this.config.texBinDir).PATH!,
      HOME: building,
      LANG: 'C.UTF-8',
      TEXMFVAR: building,
      TEXMFCACHE: building,
    };
    const result = await runProcess(this.bin('luaotfload-tool'), ['--update'], {
      cwd: building,
      env,
      timeoutMs: 30 * 60_000,
    });
    if (result.exitCode !== 0 || !(await exists(path.join(building, FONT_NAMES_DIR)))) {
      await fs.rm(building, { recursive: true, force: true });
      return null;
    }
    // luaotfload also converts every font it loads into its own format, again on each compile.
    // Convert the fonts most documents use once, with a fixed document of our own.
    const warmup = path.join(building, 'warmup');
    await fs.mkdir(warmup);
    await fs.writeFile(path.join(warmup, 'warmup.tex'), FONT_WARMUP_TEX);
    await runProcess(
      this.bin('lualatex'),
      ['-no-shell-escape', '-interaction=batchmode', 'warmup.tex'],
      { cwd: warmup, env, timeoutMs: 10 * 60_000 },
    ).catch(() => null);
    await fs.rm(warmup, { recursive: true, force: true });
    // Older versions of the cache go, and builds of processes that are gone; another process
    // (the service, or the benchmark) may be building at the same time.
    for (const entry of await fs.readdir(root)) {
      const pid = /^building-(\d+)$/.exec(entry)?.[1];
      if (entry === FONT_CACHE_VERSION || (pid && processAlive(Number(pid)))) continue;
      await fs.rm(path.join(root, entry), { recursive: true, force: true });
    }
    if (await exists(path.join(ready, FONT_NAMES_DIR))) {
      // The other process finished first; its cache is as good as this one.
      await fs.rm(building, { recursive: true, force: true });
      return ready;
    }
    await fs.rm(ready, { recursive: true, force: true });
    await fs.rename(building, ready);
    return ready;
  }

  /** Give a LuaLaTeX compile its own copy of the font names database, if it is built yet. */
  async copyFontCache(workDir: string): Promise<void> {
    void this.prepareFontCache();
    if (!this.fontCacheReady) return;
    await fs
      .cp(
        path.join(this.fontCacheReady, FONT_CACHE_DIR),
        path.join(workDir, '.texmf-var', FONT_CACHE_DIR),
        { recursive: true },
      )
      .catch(() => {});
  }

  get description(): string {
    return `latexmk (${this.config.sandbox})`;
  }

  bin(name: string): string {
    return this.config.texBinDir ? path.join(this.config.texBinDir, name) : name;
  }

  async available(): Promise<boolean> {
    const ok = await this.probe();
    if (ok) void this.prepareFontCache();
    return ok;
  }

  private async probe(): Promise<boolean> {
    if (this.config.sandbox === 'bwrap') {
      const bwrap = await runProcess('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true'], {
        cwd: process.cwd(),
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
        timeoutMs: 15_000,
      }).catch(() => null);
      if (bwrap?.exitCode !== 0) return false;
    }
    const probe =
      this.config.sandbox === 'docker'
        ? ['docker', ['image', 'inspect', this.config.dockerImage]]
        : [this.bin('latexmk'), ['-v']];
    const result = await runProcess(probe[0] as string, probe[1] as string[], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      timeoutMs: 15_000,
    }).catch(() => null);
    if (!result || result.exitCode !== 0) return false;
    if (this.config.sandbox !== 'docker') return true;
    const tex = await runProcess(this.bin('latexmk'), ['-v'], {
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
      timeoutMs: 15_000,
    }).catch(() => null);
    return tex?.exitCode === 0;
  }

  /**
   * bubblewrap: new user, pid, network, ipc and uts namespaces; only the system directories
   * and TeX Live are visible (read-only), plus the working directory (read-write).
   */
  bwrapArgs(workDir: string, env: Record<string, string>): string[] {
    const readonly = [...BWRAP_READONLY];
    if (this.config.texliveDir) readonly.push(this.config.texliveDir);
    return [
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      ...readonly.flatMap((p) => ['--ro-bind-try', p, p]),
      '--proc',
      '/proc',
      '--dev',
      '/dev',
      '--tmpfs',
      '/tmp',
      '--bind',
      workDir,
      workDir,
      '--chdir',
      workDir,
      '--clearenv',
      ...Object.entries(env).flatMap(([k, v]) => ['--setenv', k, v]),
    ];
  }

  async run(options: TexRunOptions): Promise<TexRunResult> {
    if (options.engine === 'lualatex') await this.copyFontCache(options.workDir);
    return this.runLatexmk(options);
  }

  private runLatexmk({
    workDir,
    jobName,
    engine,
    timeoutMs,
  }: TexRunOptions): Promise<TexRunResult> {
    const { sandbox, memoryBytes } = this.config;
    const env = texEnvironment(
      workDir,
      this.config.texBinDir,
      sandbox === 'bwrap' || sandbox === 'docker',
    );
    const latexmk = [this.bin('latexmk'), ...latexmkArgs(engine, jobName)];

    if (sandbox === 'docker') {
      const name = `poligon-render-${path.basename(workDir).replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const containerEnv = {
        ...env,
        HOME: '/work',
        TEXMFOUTPUT: '/work',
        TEXMFVAR: '/work/.texmf-var',
        TEXMFCACHE: '/work/.texmf-var',
      };
      const args = [
        'run',
        '--rm',
        `--name=${name}`,
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--pids-limit=128',
        `--memory=${memoryBytes}`,
        `--memory-swap=${memoryBytes}`,
        '--cpus=1',
        `--ulimit=fsize=${MAX_FILE_BYTES}`,
        '--tmpfs=/tmp:rw,noexec,nosuid,size=64m',
        `--volume=${this.config.texliveDir!}:${this.config.texliveDir!}:ro`,
        `--volume=${workDir}:/work`,
        '--workdir=/work',
        `--user=${process.getuid?.() ?? 65534}:${process.getgid?.() ?? 65534}`,
        ...Object.entries(containerEnv).map(([k, v]) => `--env=${k}=${v}`),
        this.config.dockerImage,
        ...latexmk,
      ];
      return runProcess('docker', args, {
        cwd: workDir,
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
        timeoutMs,
        onTimeout: () => {
          spawn('docker', ['kill', name], { stdio: 'ignore' }).on('error', () => {});
        },
      });
    }

    return this.runIsolated(workDir, latexmk, timeoutMs);
  }

  /**
   * Run any command the way TeX runs here (bwrap or prlimit, never docker), with the same
   * environment and limits. Also for measuring each part of a compile.
   */
  runIsolated(workDir: string, argv: string[], timeoutMs: number): Promise<TexRunResult> {
    const { sandbox, memoryBytes } = this.config;
    if (sandbox === 'docker') throw new Error('runIsolated does not run in docker');
    const env = texEnvironment(workDir, this.config.texBinDir, sandbox === 'bwrap');
    const limited = [
      'prlimit',
      `--as=${memoryBytes}`,
      `--cpu=${Math.ceil(timeoutMs / 1000) + 5}`,
      `--fsize=${MAX_FILE_BYTES}`,
      '--nofile=512',
      '--core=0',
      '--',
    ];
    const command =
      sandbox === 'bwrap'
        ? [...limited, 'bwrap', ...this.bwrapArgs(workDir, env), '--', ...argv]
        : sandbox === 'prlimit'
          ? [...limited, ...argv]
          : argv;
    return runProcess(command[0]!, command.slice(1), { cwd: workDir, env, timeoutMs });
  }
}

/** Where luaotfload keeps its font names database, under a TEXMFCACHE directory. */
const FONT_CACHE_DIR = 'luatex-cache';
const FONT_NAMES_DIR = `${FONT_CACHE_DIR}/generic/names`;
/** Bump when the cache's contents change, so a server rebuilds the one it already has. */
const FONT_CACHE_VERSION = 'v3';

/** Loads the default fonts (text, bold, italic, small caps, sans, mono, math) once. */
// Latin Modern has a separate font file per design size, chosen by the type size; headings,
// footnotes and sub/superscripts use the other sizes, so every size of each style is loaded.
const FONT_WARMUP_TEX = String.raw`\documentclass{article}
\usepackage{fontspec}
\IfFileExists{unicode-math.sty}{\usepackage{unicode-math}}{}
\newcommand\sample{Ab \textbf{Ab} \textit{Ab} \textbf{\textit{Ab}} \textsc{Ab} \textsl{Ab}
\textsf{Ab \textbf{Ab} \textit{Ab}} \texttt{Ab \textbf{Ab} \textit{Ab}} $x^2 + \int_0^1 f(x)\,dx$\par}
\newcommand\at[1]{{\fontsize{#1}{#1}\selectfont\sample}}
\begin{document}
\at{5}\at{6}\at{7}\at{8}\at{9}\at{10}\at{10.95}\at{12}\at{14.4}\at{17.28}\at{20.74}\at{24.88}
\end{document}
`;

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function exists(p: string): Promise<boolean> {
  return fs.access(p).then(
    () => true,
    () => false,
  );
}

/** System paths TeX needs, mounted read-only (missing ones are skipped). */
const BWRAP_READONLY = [
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib32',
  '/lib64',
  '/etc/texmf',
  '/etc/alternatives',
  '/etc/fonts',
  // fontconfig's cache: without it XeLaTeX rescans every font on the system on each run.
  '/var/cache/fontconfig',
  '/var/lib/texmf',
];

/** Spawn in its own process group so a timeout kills latexmk and every TeX run it started. */
export function runProcess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    onTimeout?: () => void;
  },
): Promise<TexRunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk: Buffer) => {
      if (output.length < OUTPUT_CAP) output += chunk.toString('utf8');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      options.onTimeout?.();
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, options.timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, timedOut, output: output.slice(0, OUTPUT_CAP) });
    });
  });
}
