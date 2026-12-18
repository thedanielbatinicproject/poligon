import { spawn } from 'node:child_process';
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
  constructor(private readonly config: RenderConfig) {}

  get description(): string {
    return `latexmk (${this.config.sandbox})`;
  }

  private bin(name: string): string {
    return this.config.texBinDir ? path.join(this.config.texBinDir, name) : name;
  }

  async available(): Promise<boolean> {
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

  run({ workDir, jobName, engine, timeoutMs }: TexRunOptions): Promise<TexRunResult> {
    const { sandbox, memoryBytes } = this.config;
    const env = texEnvironment(
      workDir,
      this.config.texBinDir,
      sandbox === 'bwrap' || sandbox === 'docker',
    );
    const latexmk = [this.bin('latexmk'), ...latexmkArgs(engine, jobName)];
    const cpuSeconds = Math.ceil(timeoutMs / 1000) + 5;

    if (sandbox === 'docker') {
      const name = `poligon-render-${path.basename(workDir).replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const containerEnv = {
        ...env,
        HOME: '/work',
        TEXMFOUTPUT: '/work',
        TEXMFVAR: '/work/.texmf-var',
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

    const limited = [
      'prlimit',
      `--as=${memoryBytes}`,
      `--cpu=${cpuSeconds}`,
      `--fsize=${MAX_FILE_BYTES}`,
      '--nofile=512',
      '--core=0',
      '--',
    ];
    if (sandbox === 'bwrap') {
      const command = [...limited, 'bwrap', ...this.bwrapArgs(workDir, env), '--', ...latexmk];
      return runProcess(command[0]!, command.slice(1), { cwd: workDir, env, timeoutMs });
    }

    const command = sandbox === 'prlimit' ? [...limited, ...latexmk] : latexmk;
    return runProcess(command[0]!, command.slice(1), { cwd: workDir, env, timeoutMs });
  }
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
