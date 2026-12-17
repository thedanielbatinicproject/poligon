import { fileTypeFromBuffer } from 'file-type';
import type { FileKind } from '@poligon/shared';
import { badRequest } from '../../http/errors.js';

type Rule = { kind: FileKind; mime: string; binary: boolean };

/** What may be uploaded, by extension. Binary formats are checked against their real content. */
const RULES: Record<string, Rule> = {
  png: { kind: 'image', mime: 'image/png', binary: true },
  jpg: { kind: 'image', mime: 'image/jpeg', binary: true },
  jpeg: { kind: 'image', mime: 'image/jpeg', binary: true },
  gif: { kind: 'image', mime: 'image/gif', binary: true },
  pdf: { kind: 'pdf', mime: 'application/pdf', binary: true },
  bib: { kind: 'bib', mime: 'text/x-bibtex; charset=utf-8', binary: false },
  tex: { kind: 'tex', mime: 'text/x-tex; charset=utf-8', binary: false },
  sty: { kind: 'tex', mime: 'text/x-tex; charset=utf-8', binary: false },
  cls: { kind: 'tex', mime: 'text/x-tex; charset=utf-8', binary: false },
  bst: { kind: 'other', mime: 'text/plain; charset=utf-8', binary: false },
  txt: { kind: 'other', mime: 'text/plain; charset=utf-8', binary: false },
  csv: { kind: 'other', mime: 'text/csv; charset=utf-8', binary: false },
};

/**
 * Turn an uploaded file name into one that is safe on disk and in LaTeX:
 * "Slika 1 (čista).PNG" → "Slika-1-cista.png". Only letters, digits, '.', '-' and '_' remain.
 */
export function sanitizeFileName(original: string): string {
  const base = original.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  const cleanStem = stem
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  if (!cleanStem || !ext) throw badRequest('Neispravan naziv datoteke', 'invalid_file_name');
  return `${cleanStem}.${ext}`;
}

export type CheckedFile = { name: string; kind: FileKind; mimeType: string; extension: string };

/** Validate an upload by name and content; throws a 400 with a readable reason. */
export async function checkUpload(originalName: string, data: Buffer): Promise<CheckedFile> {
  const name = sanitizeFileName(originalName);
  const extension = name.slice(name.lastIndexOf('.') + 1);
  const rule = RULES[extension];
  if (!rule) {
    throw badRequest(
      `Vrsta datoteke .${extension} nije dopuštena (dopušteno: ${Object.keys(RULES).join(', ')})`,
      'file_type_not_allowed',
    );
  }
  if (data.length === 0) throw badRequest('Datoteka je prazna', 'empty_file');

  if (rule.binary) {
    const detected = await fileTypeFromBuffer(data);
    if (detected?.mime !== rule.mime) {
      throw badRequest('Sadržaj datoteke ne odgovara njezinoj ekstenziji', 'file_content_mismatch');
    }
  } else {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      throw badRequest('Tekstualna datoteka mora biti u UTF-8 kodiranju', 'file_not_utf8');
    }
    if (text.includes('\u0000')) {
      throw badRequest('Tekstualna datoteka sadrži binarne podatke', 'file_content_mismatch');
    }
  }
  return { name, kind: rule.kind, mimeType: rule.mime, extension: `.${extension}` };
}
