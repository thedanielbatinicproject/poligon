import {
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';

type Entry = [string, (string | 0)?, string?];
type PackageData = { m: Entry[]; e: Entry[]; d: string[] };
type Data = {
  base: { m: Entry[]; e: Entry[]; s: [string, string][] };
  packages: Record<string, PackageData>;
};

let dataPromise: Promise<Data> | null = null;
/** 1.3 MB of completion data, fetched the first time someone types a backslash. */
function loadData(): Promise<Data> {
  dataPromise ??= import('./data/latex-completions.json').then((m) => m.default as unknown as Data);
  return dataPromise;
}

/** VS Code snippet syntax → CodeMirror's, which knows `${1:text}` and `${1}` but not bare `$1`. */
export function toCmSnippet(snippet: string): string {
  return snippet
    .replace(
      /\$\{(\d+):([^}]*)\}/g,
      (_m, n: string, text: string) => `\${${n}:${text.replace(/[{}]/g, '')}}`,
    )
    .replace(/\$(\d+)/g, '${$1}');
}

function commandCompletion([name, snippet, detail]: Entry, boost = 0): Completion {
  const label = `\\${name}`;
  if (snippet)
    return snippetCompletion(`\\${toCmSnippet(snippet)}`, {
      label,
      detail,
      type: 'function',
      boost,
    });
  return { label, detail, type: 'function', boost };
}

const USEPACKAGE = /\\usepackage(?:\[[^\]]*\])?\{([^}]+)\}/g;
const DOCUMENTCLASS = /\\documentclass(?:\[[^\]]*\])?\{([^}]+)\}/;

/** Packages the document loads, plus what they depend on. */
function packagesIn(text: string, data: Data): Set<string> {
  const found = new Set<string>(['latex-document']);
  const cls = DOCUMENTCLASS.exec(text)?.[1]?.trim();
  if (cls) found.add(`class-${cls}`);
  for (const match of text.matchAll(USEPACKAGE)) {
    for (const p of match[1]!.split(',')) found.add(p.trim());
  }
  const queue = [...found];
  while (queue.length) {
    const p = queue.pop()!;
    for (const dep of data.packages[p]?.d ?? []) {
      if (!found.has(dep)) {
        found.add(dep);
        queue.push(dep);
      }
    }
  }
  return found;
}

type Context = {
  files: () => string[];
  /** Text of the project's other files, for \\ref labels and \\cite keys from .bib files. */
  projectText?: () => string;
  /** When it returns a handler, `\insertimage` is offered and calls it (v2 had this). */
  insertImage?: () => (() => void) | undefined;
};

const LABEL = /\\label\{([^}]+)\}/g;
const BIBKEY = /@\w+\s*\{\s*([^,\s]+)\s*,/g;

/**
 * Completion for LaTeX: commands from the loaded packages, environment names after \begin,
 * \ref/\eqref to labels in the text, file names after \includegraphics/\input/\bibliography,
 * and \cite keys from \bibitem entries.
 */
export function latexCompletionSource(ctx: Context) {
  let cache: { text: string; commands: Completion[] } | null = null;

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);

    const arg = /\\(\w+\*?)(?:\[[^\]]*\])?\{([^}]*)$/.exec(before);
    if (arg) {
      const [, cmd, typed] = arg as unknown as [string, string, string];
      const from = context.pos - typed.length;
      const own = context.state.doc.toString();
      const text = ctx.projectText ? `${own}\n${ctx.projectText()}` : own;
      if (cmd === 'begin' || cmd === 'end') {
        const data = await loadData();
        const names = environmentCompletions(own, data);
        // After \begin{ with nothing closed yet, insert the whole block including \end.
        const closed = context.state.sliceDoc(context.pos, context.pos + 1) === '}';
        const options =
          cmd === 'begin' && !closed
            ? names.map((n) =>
                snippetCompletion(`${n}}\n\t\${}\n\\end{${n}}`, { label: n, type: 'type' }),
              )
            : names.map((n) => ({ label: n, type: 'type' }));
        return { from, options, validFor: /^[\w*]*$/ };
      }
      if (/^(ref|eqref|autoref|cref|Cref|pageref|nameref)$/.test(cmd)) {
        const labels = [...text.matchAll(LABEL)].map((m) => ({ label: m[1]!, type: 'variable' }));
        return { from, options: labels, validFor: /^[^}]*$/ };
      }
      if (/^(cite|citep|citet|parencite|textcite|autocite|nocite)$/.test(cmd)) {
        const keys = new Set<string>();
        for (const m of text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)) keys.add(m[1]!);
        for (const m of text.matchAll(BIBKEY)) keys.add(m[1]!);
        return {
          from: from + typed.lastIndexOf(',') + 1,
          options: [...keys].map((k) => ({ label: k, type: 'constant' })),
          validFor: /^[^,}]*$/,
        };
      }
      if (/^(includegraphics|input|include|bibliography|addbibresource|includepdf)$/.test(cmd)) {
        const options = fileOptions(cmd, ctx.files()).map((f) => ({ label: f, type: 'text' }));
        return { from, options, validFor: /^[^}]*$/ };
      }
      if (cmd === 'usepackage') {
        const data = await loadData();
        const options = Object.keys(data.packages)
          .filter((p) => !p.startsWith('class-'))
          .map((p) => ({ label: p, type: 'namespace' }));
        return { from: from + typed.lastIndexOf(',') + 1, options, validFor: /^[\w-]*$/ };
      }
      return null;
    }

    const word = context.matchBefore(/\\[a-zA-Z@]*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    const data = await loadData();
    const text = context.state.doc.toString();
    if (!cache || cache.text !== text) {
      cache = { text, commands: commandCompletions(text, data) };
    }
    const onInsertImage = ctx.insertImage?.();
    const options = onInsertImage
      ? [insertImageCompletion(onInsertImage), ...cache.commands]
      : cache.commands;
    return { from: word.from, options, validFor: /^\\[a-zA-Z@]*$/ };
  };
}

/** `\insertimage`: removes what was typed and opens the image picker. */
const strip = (name: string) => name.replace(/\.[^./]+$/, '');

/**
 * File names that fit a command's argument, written the way LaTeX expects them: \\include and
 * \\bibliography take names without the extension, \\includegraphics only pictures and PDFs.
 */
export function fileOptions(cmd: string, files: string[]): string[] {
  const ext = (f: string) => f.slice(f.lastIndexOf('.') + 1).toLowerCase();
  switch (cmd) {
    case 'includegraphics':
      return files.filter((f) => ['png', 'jpg', 'jpeg', 'gif', 'pdf'].includes(ext(f)));
    case 'includepdf':
      return files.filter((f) => ext(f) === 'pdf');
    case 'include':
      return files.filter((f) => ext(f) === 'tex').map(strip);
    case 'input':
      return files.filter((f) => ['tex', 'sty', 'cls', 'txt', 'csv'].includes(ext(f)));
    case 'bibliography':
      return files.filter((f) => ext(f) === 'bib').map(strip);
    case 'addbibresource':
      return files.filter((f) => ext(f) === 'bib');
    default:
      return files;
  }
}

function insertImageCompletion(open: () => void): Completion {
  return {
    label: '\\insertimage',
    detail: 'slika iz datoteka dokumenta',
    type: 'function',
    boost: 99,
    apply: (view, _completion, from, to) => {
      view.dispatch({ changes: { from, to, insert: '' } });
      open();
    },
  };
}

function commandCompletions(text: string, data: Data): Completion[] {
  const seen = new Set<string>();
  const out: Completion[] = [];
  const add = (entries: Entry[], boost: number) => {
    for (const e of entries) {
      const key = e[0];
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(commandCompletion(e, boost));
    }
  };
  add(data.base.m, 2);
  for (const p of packagesIn(text, data)) add(data.packages[p]?.m ?? [], 1);
  for (const [name, detail] of data.base.s) {
    if (!seen.has(name)) out.push({ label: `\\${name}`, detail, type: 'constant', boost: -1 });
  }
  // Commands the document itself defines.
  for (const m of text.matchAll(/\\(?:re)?newcommand\*?\{?\\([a-zA-Z@]+)/g)) {
    if (!seen.has(m[1]!))
      out.push({ label: `\\${m[1]}`, type: 'function', detail: 'newcommand', boost: 3 });
  }
  return out;
}

function environmentCompletions(text: string, data: Data): string[] {
  const names = new Set<string>();
  for (const [name] of data.base.e) names.add(name);
  for (const p of packagesIn(text, data))
    for (const [name] of data.packages[p]?.e ?? []) names.add(name);
  for (const m of text.matchAll(/\\newenvironment\{([^}]+)\}/g)) names.add(m[1]!);
  return [...names];
}
