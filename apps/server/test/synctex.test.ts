import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SyncTex } from '../src/render/synctex.js';

/**
 * Written by pdfTeX for a main file with `\input{ch/uvod}` (see fixtures). Expected values were
 * checked against the `synctex` command line tool of TeX Live.
 */
const SAMPLE = fs.readFileSync(path.join(__dirname, 'fixtures/sample.synctex'), 'utf8');

describe('SyncTeX', () => {
  const st = SyncTex.fromGzip(gzipSync(SAMPLE.replaceAll('WORKDIR', '/tmp/poligon-render-x')));

  it('finds where a source line is typeset', () => {
    const [box] = st.forward({ file: null, line: 4 });
    expect(box!.page).toBe(1);
    expect(box!.x).toBeCloseTo(133.768, 2);
    expect(box!.y + box!.height).toBeCloseTo(158.523, 2); // synctex view: v
    expect(box!.width).toBeCloseTo(343.711, 2);
  });

  it('finds lines of included files by their project path', () => {
    const [box] = st.forward({ file: 'ch/uvod.tex', line: 3 });
    expect(box!.y + box!.height).toBeCloseTo(182.433, 2);
    expect(st.forward({ file: 'nema.tex', line: 1 })).toEqual([]);
  });

  it('uses the next typeset line for lines that print nothing', () => {
    const [box] = st.forward({ file: null, line: 2 }); // \begin{document}
    expect(box).toBeDefined();
  });

  it('maps a point on the page back to the source', () => {
    expect(st.inverse(1, 150, 120)).toEqual({ file: null, line: 3 }); // synctex edit: 3
    expect(st.inverse(1, 140, 190)).toEqual({ file: 'ch/uvod.tex', line: 3 });
    expect(st.inverse(9, 140, 190)).toBeNull();
  });

  it('knows files announced inside the content (LuaTeX writes them where they are opened)', () => {
    const lines = SAMPLE.replaceAll('WORKDIR', '/w').split('\n');
    const input = lines.findIndex((l) => l.startsWith('Input:5:'));
    const [moved] = lines.splice(input, 1);
    lines.splice(lines.findIndex((l) => l.startsWith('{1')) + 1, 0, moved!);
    const late = SyncTex.parse(lines.join('\n'));
    expect(late.inverse(1, 140, 190)).toEqual({ file: 'ch/uvod.tex', line: 3 });
  });

  it('never names files outside the project', () => {
    for (let y = 0; y < 800; y += 20) {
      const place = st.inverse(1, 300, y);
      if (place?.file) expect(place.file.startsWith('/')).toBe(false);
    }
  });
});
