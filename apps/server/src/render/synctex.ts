import { gunzipSync } from 'node:zlib';
import type { PdfBox, SourcePlace } from '@poligon/shared';

/** A line of typeset text (an hbox inside a vbox) and the source lines it was made from. */
type LineBox = {
  page: number;
  tag: number;
  line: number;
  x: number;
  /** Baseline. */
  y: number;
  width: number;
  height: number;
  depth: number;
  /** Positions inside the box that know their source line (glue, kerns, characters, math). */
  points: { tag: number; line: number; x: number }[];
};

/** sp per PDF point: 65536 sp per TeX point, 72.27 TeX points per inch, 72 PDF points. */
const SP_PER_BP = 65781.76;

/** Not even huge theses get near this; a bigger file is refused rather than parsed. */
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

/**
 * SyncTeX data of one compile (the `.synctex.gz` TeX writes with -synctex=1), parsed into the
 * typeset lines of each page. Only what forward and inverse search need is kept.
 *
 * The format is line based: `Input:<tag>:<path>` names the source files, `{n` / `}n` open and
 * close page n, `[` / `]` vboxes, `(` / `)` hboxes, and `x`, `k`, `g`, `$` are points
 * (character, kern, glue, math), each `<tag>,<line>:<x>,<y>[:<w>,<h>,<d>]` in scaled points.
 */
export class SyncTex {
  private readonly boxes: LineBox[] = [];
  /** Input tag → project path; null for the main file; absent for files outside the project. */
  private readonly inputs = new Map<number, string | null>();

  private constructor() {}

  static fromGzip(data: Buffer): SyncTex {
    return SyncTex.parse(gunzipSync(data, { maxOutputLength: MAX_UNCOMPRESSED_BYTES }).toString());
  }

  /** `rootName` is the main file's name in the working directory ("poligon-root.tex"). */
  static parse(text: string, rootName = 'poligon-root.tex'): SyncTex {
    const st = new SyncTex();
    let unit = 1;
    let mag = 1;
    let xOffset = 0;
    let yOffset = 0;
    let rootDir: string | null = null;
    const rawInputs: [number, string][] = [];

    let page = 0;
    // Open boxes: 'v' for vboxes, or the line box an hbox belongs to.
    const stack: ('v' | LineBox | 'h')[] = [];
    const toBp = (sp: string | undefined) => (Number(sp) * unit * mag) / SP_PER_BP;

    let inContent = false;
    for (const line of text.split('\n')) {
      // Files opened later (\input, \include) are announced where they are opened.
      if (line.startsWith('Input:')) {
        const input = /^Input:(\d+):(.*)$/.exec(line);
        if (input) rawInputs.push([Number(input[1]), input[2]!]);
        continue;
      }
      if (!inContent) {
        const [key, value] = [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)];
        if (key === 'Unit') unit = Number(value) || 1;
        else if (key === 'Magnification') mag = (Number(value) || 1000) / 1000;
        else if (key === 'X Offset') xOffset = Number(value) || 0;
        else if (key === 'Y Offset') yOffset = Number(value) || 0;
        else if (key === 'Content') inContent = true;
        continue;
      }
      const kind = line[0];
      if (kind === '{') {
        page = Number(line.slice(1));
        stack.length = 0;
      } else if (kind === '}') {
        page = 0;
      } else if (kind === '[') {
        stack.push('v');
      } else if (kind === ']' || kind === ')') {
        stack.pop();
      } else if (kind === '(' || kind === 'h' || kind === 'v') {
        const m = /^.(\d+),(\d+):(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/.exec(line);
        if (!m) {
          if (kind === '(') stack.push('h');
          continue;
        }
        const top = stack[stack.length - 1];
        // An hbox right inside a vbox is a typeset line; deeper hboxes belong to that line.
        if (kind === '(' && (top === 'v' || top === undefined) && page > 0) {
          const box: LineBox = {
            page,
            tag: Number(m[1]),
            line: Number(m[2]),
            x: toBp(m[3]) + xOffset,
            y: toBp(m[4]) + yOffset,
            width: toBp(m[5]),
            height: toBp(m[6]),
            depth: toBp(m[7]),
            points: [],
          };
          if (box.width > 0) st.boxes.push(box);
          stack.push(box);
        } else if (kind === '(') {
          stack.push(typeof top === 'object' ? top : 'h');
        }
      } else if (kind === 'x' || kind === 'k' || kind === 'g' || kind === '$') {
        const owner = stack[stack.length - 1];
        if (typeof owner !== 'object') continue;
        const m = /^.(\d+),(\d+):(-?\d+),(-?\d+)/.exec(line);
        if (m)
          owner.points.push({ tag: Number(m[1]), line: Number(m[2]), x: toBp(m[3]) + xOffset });
      }
    }

    // Paths are absolute inside the compile's working directory; keep the project path only.
    for (const [, path] of rawInputs) {
      const clean = path.replace(/\/\.\//g, '/');
      if (rootDir === null && clean.endsWith(`/${rootName}`)) {
        rootDir = clean.slice(0, -rootName.length);
      }
    }
    for (const [tag, path] of rawInputs) {
      const clean = path.replace(/\/\.\//g, '/');
      if (!rootDir || !clean.startsWith(rootDir)) continue;
      const rel = clean.slice(rootDir.length);
      st.inputs.set(tag, rel === rootName ? null : rel);
    }
    return st;
  }

  private tagOf(file: string | null): number | undefined {
    for (const [tag, path] of this.inputs) if (path === file) return tag;
    return undefined;
  }

  /**
   * Where a source line ended up in the PDF: the typeset lines made from it, all on the first
   * page it appears on. A line that produced nothing (a comment, \begin{…}) uses the nearest
   * following line, else the nearest one before.
   */
  forward(place: SourcePlace): PdfBox[] {
    const tag = this.tagOf(place.file);
    if (tag === undefined) return [];
    const linesOf = (box: LineBox) => {
      const out = new Set<number>();
      if (box.tag === tag) out.add(box.line);
      for (const p of box.points) if (p.tag === tag) out.add(p.line);
      return out;
    };
    let best: number | null = null;
    for (const box of this.boxes) {
      for (const l of linesOf(box)) {
        if (l === place.line) {
          best = l;
          break;
        }
        // Prefer the closest line after the wanted one, then the closest before it.
        const score = (n: number) => (n >= place.line ? n - place.line : 1e6 + place.line - n);
        if (best === null || score(l) < score(best)) best = l;
      }
      if (best === place.line) break;
    }
    if (best === null) return [];
    const hits = this.boxes.filter((b) => linesOf(b).has(best));
    const page = hits[0]?.page;
    return hits
      .filter((b) => b.page === page && b.height + b.depth > 0)
      .map((b) => ({
        page: b.page,
        x: b.x,
        y: b.y - b.height,
        width: b.width,
        height: b.height + b.depth,
      }));
  }

  /** The source line behind a point on a page (PDF points from the top-left corner). */
  inverse(page: number, x: number, y: number): SourcePlace | null {
    const onPage = this.boxes.filter((b) => b.page === page);
    if (onPage.length === 0) return null;
    const distance = (b: LineBox) => {
      const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - b.x - b.width : 0;
      const top = b.y - b.height;
      const bottom = b.y + b.depth;
      const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
      return dy * 4 + dx; // a line above or below is further away than text beside it
    };
    let box = onPage[0]!;
    for (const b of onPage) if (distance(b) < distance(box)) box = b;

    // Within the line, the last known position left of the click (else the first one).
    const known = box.points.filter((p) => this.inputs.has(p.tag));
    let hit: LineBox['points'][number] | undefined;
    for (const p of known) if (p.x <= x && (!hit || p.x >= hit.x)) hit = p;
    hit ??= known[0];
    if (hit) return { file: this.inputs.get(hit.tag) ?? null, line: hit.line };
    if (this.inputs.has(box.tag)) return { file: this.inputs.get(box.tag) ?? null, line: box.line };
    return null;
  }
}
