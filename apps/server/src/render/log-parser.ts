import type { Diagnostic } from '@poligon/shared';

const MAX_DIAGNOSTICS = 100;

/** "./main.tex" → "main.tex"; paths inside TeX Live stay as they are. */
function cleanFile(file: string): string {
  return file.replace(/^\.\//, '');
}

/**
 * Turn a TeX log (written with -file-line-error and a wide max_print_line) into a short list
 * of errors and warnings. Errors come first, in log order; duplicates are dropped.
 */
export function parseTexLog(log: string): Diagnostic[] {
  const lines = log.split(/\r?\n/);
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const seen = new Set<string>();
  const push = (list: Diagnostic[], d: Diagnostic) => {
    const key = `${d.severity}|${d.file}|${d.line}|${d.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(d);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // ./main.tex:12: Undefined control sequence.
    const fileLine = /^(.*?\.(?:tex|sty|cls|bbl|aux|toc|ltx|def|cfg|clo)):(\d+): (.*)$/.exec(line);
    if (fileLine) {
      let message = fileLine[3]!.trim();
      // The offending source follows as "l.12 \foo" (plus a continuation line); show it.
      const context = lines.slice(i + 1, i + 8).find((l) => /^l\.\d+ /.test(l));
      if (context) message += ` — ${context.replace(/^l\.\d+ /, '').trim()}`;
      push(errors, {
        severity: 'error',
        file: cleanFile(fileLine[1]!),
        line: Number(fileLine[2]),
        message: message.slice(0, 500),
      });
      continue;
    }

    // ! Emergency stop. / ! LaTeX Error: ... (without file:line)
    if (line.startsWith('! ')) {
      const message = line.slice(2).trim();
      if (message === 'Emergency stop.' && errors.length > 0) continue;
      const context = lines.slice(i + 1, i + 8).find((l) => /^l\.\d+ /.test(l));
      push(errors, {
        severity: 'error',
        file: null,
        line: context ? Number(/^l\.(\d+)/.exec(context)![1]) : null,
        message: message.slice(0, 500),
      });
      continue;
    }

    // LaTeX Warning: Reference `x' on page 1 undefined on input line 12.
    // Package hyperref Warning: ... on input line 7.
    const warning = /^(?:LaTeX|Package (\S+)|Class (\S+)) Warning: (.*)$/.exec(line);
    if (warning) {
      let message = warning[3]!;
      // Package warnings continue on lines starting with "(pkgname)".
      const pkg = warning[1] ?? warning[2];
      for (let j = i + 1; pkg && j < lines.length && lines[j]!.startsWith(`(${pkg})`); j++) {
        message += ' ' + lines[j]!.slice(pkg.length + 2).trim();
      }
      const onLine = /on input line (\d+)\.?/.exec(message);
      push(warnings, {
        severity: 'warning',
        file: null,
        line: onLine ? Number(onLine[1]) : null,
        message: (pkg ? `${pkg}: ` : '') + message.trim().slice(0, 500),
      });
      continue;
    }

    // Overfull \hbox (12.3pt too wide) in paragraph at lines 10--12
    const box =
      /^((?:Overfull|Underfull) \\[hv]box .*?)(?: (?:in paragraph|in alignment|detected) at lines? (\d+)(?:--\d+)?)?$/.exec(
        line,
      );
    if (box && /^(Overfull|Underfull)/.test(line)) {
      push(warnings, {
        severity: 'info',
        file: null,
        line: box[2] ? Number(box[2]) : null,
        message: box[1]!.trim(),
      });
    }
  }

  return [...errors, ...warnings].slice(0, MAX_DIAGNOSTICS);
}

/** One line for the UI: the first error, or a generic message. */
export function summarizeFailure(diagnostics: Diagnostic[], fallback: string): string {
  const first = diagnostics.find((d) => d.severity === 'error');
  if (!first) return fallback;
  if (first.line === null) return first.message;
  // A line number alone would point into the document; errors inside a package name the file.
  return first.file === null
    ? `${first.message} (linija ${first.line})`
    : `${first.message} (${first.file}:${first.line})`;
}
