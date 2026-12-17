import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';
import type { DocumentImage } from '../llm/types.js';

const run = promisify(execFile);

export const ALLOWED_MIME = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
} as const;

export type AllowedMime = keyof typeof ALLOWED_MIME;

/** Dosyanın ilk baytlarına bakarak gerçek türünü belirler (uzantıya güvenmez). */
export function sniffMime(buf: Buffer): AllowedMime | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04)
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return null;
}

/** PDF'in ilk sayfalarını PNG'ye çevirir (poppler-utils / pdftoppm gerekir). */
export async function pdfToImages(file: string, maxPages = 2, opts: { dpi?: number; firstPage?: number; jpeg?: boolean } = {}): Promise<DocumentImage[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'staj-pdf-'));
  const first = opts.firstPage ?? 1;
  try {
    // JPEG: telefonla çekilmiş/taranmış çok sayfalı defterlerde PNG'den çok daha küçük
    const fmt = opts.jpeg ? ['-jpeg', '-jpegopt', 'quality=80'] : ['-png'];
    await run('pdftoppm', [...fmt, '-r', String(opts.dpi ?? 130), '-f', String(first), '-l', String(first + maxPages - 1), file, path.join(dir, 'p')], {
      timeout: 120_000,
    });
    const pages = (await readdir(dir)).filter((f) => /\.(png|jpg)$/.test(f)).sort();
    return Promise.all(
      pages.map(async (p) => ({
        mimeType: p.endsWith('.jpg') ? ('image/jpeg' as const) : ('image/png' as const),
        base64: (await readFile(path.join(dir, p))).toString('base64'),
      })),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function loadImages(file: string, mime: string): Promise<DocumentImage[]> {
  if (mime === 'application/pdf') return pdfToImages(file);
  if (mime === 'image/png' || mime === 'image/jpeg') return [{ mimeType: mime, base64: (await readFile(file)).toString('base64') }];
  return [];
}

export interface XlsxSummary {
  sheetCount: number;
  rows: string[][];
}

/** xlsx dosyasını açar ve ilk sayfanın dolu satırlarını metin olarak döndürür. */
export async function readXlsx(file: string, maxRows = 40): Promise<XlsxSummary> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const rows: string[][] = [];
  ws?.eachRow({ includeEmpty: false }, (row) => {
    if (rows.length >= maxRows) return;
    const values = (row.values as unknown[]).slice(1).map((v) => {
      if (v == null) return '';
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (typeof v === 'object' && v && 'text' in v) return String((v as { text: unknown }).text);
      if (typeof v === 'object' && v && 'result' in v) return String((v as { result: unknown }).result);
      return String(v);
    });
    rows.push(values);
  });
  return { sheetCount: wb.worksheets.length, rows };
}
