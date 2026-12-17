import { describe, expect, it } from 'vitest';
import { parseTexLog, summarizeFailure } from '../src/render/log-parser.js';

const failing = `This is pdfTeX, Version 3.141592653-2.6-1.40.25
(./main.tex
LaTeX2e <2023-11-01>
./main.tex:5: Undefined control sequence.
l.5 Ovo je \\nepoznato
                       naredba.
./main.tex:9: LaTeX Error: File \`nema.sty' not found.
l.9 \\usepackage{nema}
! Emergency stop.
<*> main.tex
`;

const warningsOnly = `(./main.tex
LaTeX Warning: Reference \`sl:1' on page 1 undefined on input line 12.
Package hyperref Warning: Token not allowed in a PDF string (Unicode):
(hyperref)                removing \`math shift' on input line 20.
Overfull \\hbox (12.34pt too wide) in paragraph at lines 30--31
Underfull \\vbox (badness 10000) has occurred while \\output is active []
LaTeX Warning: Reference \`sl:1' on page 1 undefined on input line 12.
)`;

describe('parseTexLog', () => {
  it('finds errors with file, line and the offending source', () => {
    const d = parseTexLog(failing);
    expect(d).toEqual([
      {
        severity: 'error',
        file: 'main.tex',
        line: 5,
        message: 'Undefined control sequence. — Ovo je \\nepoznato',
      },
      {
        severity: 'error',
        file: 'main.tex',
        line: 9,
        message: "LaTeX Error: File `nema.sty' not found. — \\usepackage{nema}",
      },
    ]);
    // An error in another file names it; one in the document itself (file null) gives the line.
    expect(summarizeFailure(d, 'x')).toBe(
      'Undefined control sequence. — Ovo je \\nepoznato (main.tex:5)',
    );
    expect(summarizeFailure([{ ...d[0]!, file: null }], 'x')).toBe(
      'Undefined control sequence. — Ovo je \\nepoznato (linija 5)',
    );
  });

  it('collects warnings and box notices once each', () => {
    const d = parseTexLog(warningsOnly);
    expect(d).toEqual([
      {
        severity: 'warning',
        file: null,
        line: 12,
        message: "Reference `sl:1' on page 1 undefined on input line 12.",
      },
      {
        severity: 'warning',
        file: null,
        line: 20,
        message:
          "hyperref: Token not allowed in a PDF string (Unicode): removing `math shift' on input line 20.",
      },
      { severity: 'info', file: null, line: 30, message: 'Overfull \\hbox (12.34pt too wide)' },
      {
        severity: 'info',
        file: null,
        line: null,
        message: 'Underfull \\vbox (badness 10000) has occurred while \\output is active []',
      },
    ]);
  });

  it('reports a bare "!" error when there is no file:line form', () => {
    expect(parseTexLog("! I can't find file `x'.\nl.3 \\input{x}")).toEqual([
      { severity: 'error', file: null, line: 3, message: "I can't find file `x'." },
    ]);
    expect(summarizeFailure([], 'Kompajliranje nije uspjelo')).toBe('Kompajliranje nije uspjelo');
  });
});
