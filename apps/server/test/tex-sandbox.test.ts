import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalTexRunner, runProcess } from '../src/render/tex-runner.js';

function hasLatexmk(): boolean {
  try {
    execFileSync('latexmk', ['-v'], { stdio: 'ignore' });
    execFileSync('pdflatex', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function hasBwrap(): boolean {
  try {
    execFileSync('bwrap', ['--ro-bind', '/', '/', '--unshare-all', 'true'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const sandbox = process.env.TEST_TEX_SANDBOX === 'prlimit' || !hasBwrap() ? 'prlimit' : 'bwrap';
const runner = new LocalTexRunner({
  sandbox,
  texBinDir: null,
  dockerImage: 'unused',
  texliveDir: null,
  timeoutMs: 60_000,
  memoryBytes: 1024 * 1024 * 1024,
  concurrency: 1,
});

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'poligon-tex-test-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const compile = async (body: string) => {
  await fs.writeFile(
    path.join(dir, 'job.tex'),
    `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`,
  );
  const result = await runner.run({
    workDir: dir,
    jobName: 'job',
    engine: 'pdflatex',
    timeoutMs: 60_000,
  });
  const log = await fs.readFile(path.join(dir, 'job.log'), 'utf8').catch(() => '');
  return { ...result, log };
};

describe('runProcess', () => {
  it('kills the whole process group on timeout', async () => {
    const started = Date.now();
    const result = await runProcess('sh', ['-c', 'sleep 30 & sleep 30'], {
      cwd: os.tmpdir(),
      env: { PATH: '/usr/bin:/bin' },
      timeoutMs: 300,
    });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe.skipIf(!hasLatexmk())(`TeX sandbox (real latexmk, ${sandbox})`, () => {
  it('compiles a simple document', async () => {
    const r = await compile('Pozdrav, svijete.');
    expect(r.exitCode).toBe(0);
    const pdf = await fs.readFile(path.join(dir, 'job.pdf'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);

  it('does not run shell commands (\\write18)', async () => {
    const marker = path.join(dir, 'pwned');
    const r = await compile(`\\immediate\\write18{touch ${marker}}x`);
    await expect(fs.access(marker)).rejects.toThrow();
    expect(r.log).not.toMatch(/runsystem\(touch.*executed/);
  }, 60_000);

  it('does not read files outside the working directory', async () => {
    const r = await compile('\\input{/etc/hostname}');
    expect(r.exitCode).not.toBe(0);
    expect(r.log).toMatch(/not\s+allowed|I can't find file|cannot be opened|not found/i);
  }, 60_000);

  it('does not write files outside the working directory', async () => {
    const target = path.join(os.tmpdir(), `poligon-escape-${process.pid}.txt`);
    await compile(
      `\\newwrite\\f\\immediate\\openout\\f=${target}\\immediate\\write\\f{x}\\immediate\\closeout\\f x`,
    );
    await expect(fs.access(target)).rejects.toThrow();
  }, 60_000);

  it('ignores a latexmkrc in the working directory (it would be Perl code)', async () => {
    const marker = path.join(dir, 'rc-ran');
    await fs.writeFile(path.join(dir, 'latexmkrc'), `system("touch ${marker}");\n`);
    await compile('x');
    await expect(fs.access(marker)).rejects.toThrow();
  }, 60_000);

  it.runIf(sandbox === 'bwrap')('bwrap hides the system and the network', async () => {
    const script = [
      'echo net=$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " ")',
      'test -e /root/.bashrc && echo root-visible || echo root-hidden',
      'test -e /home && echo home-visible || echo home-hidden',
      'touch /usr/x 2>/dev/null && echo usr-writable || echo usr-readonly',
      'touch ok && echo workdir-writable',
      'echo pid=$$',
    ].join('; ');
    const env = { PATH: '/usr/bin:/bin' };
    const result = await runProcess(
      'bwrap',
      [...runner.bwrapArgs(dir, env), '--', 'sh', '-c', script],
      { cwd: dir, env, timeoutMs: 10_000 },
    );
    expect(result.output.trim().split('\n')).toEqual([
      'net=lo',
      'root-hidden',
      'home-hidden',
      'usr-readonly',
      'workdir-writable',
      // Own pid namespace: bwrap is pid 1, the shell gets a tiny pid.
      expect.stringMatching(/^pid=[1-3]$/),
    ]);
  });

  it('reports errors with file and line', async () => {
    const r = await compile('\\nepoznatanaredba');
    expect(r.exitCode).not.toBe(0);
    expect(r.log).toMatch(/job\.tex:3: Undefined control sequence/);
  }, 60_000);
});
