import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DocumentImage } from '../llm/types.js';
import { parsePageSizes, runPoppler } from './poppler.js';
import { openXlsx } from './xlsx.js';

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

/** Sayfa görüntüsünün uzun kenarı bu pikseli aşmaz; daha büyük sayfa düşük çözünürlükte çizilir. */
const MAX_PAGE_PX = 4000;

/** PDF'in ilk sayfalarını PNG'ye çevirir (poppler-utils / pdftoppm gerekir). */
export async function pdfToImages(file: string, maxPages = 2, opts: { dpi?: number; firstPage?: number; jpeg?: boolean } = {}): Promise<DocumentImage[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'staj-pdf-'));
  const first = opts.firstPage ?? 1;
  const range = ['-f', String(first), '-l', String(first + maxPages - 1)];
  try {
    // JPEG: telefonla çekilmiş/taranmış çok sayfalı defterlerde PNG'den çok daha küçük
    const fmt = opts.jpeg ? ['-jpeg', '-jpegopt', 'quality=80'] : ['-png'];
    const { stdout } = await runPoppler('pdfinfo', [...range, file], { timeout: 15_000 });
    const longest = Math.max(1, ...[...parsePageSizes(stdout).values()].flatMap((s) => [s.w, s.h]));
    const dpi = Math.min(opts.dpi ?? 130, (MAX_PAGE_PX * 72) / longest);
    // -cropbox: pdfinfo'nun bildirdiği ve görüntüleyicilerin gösterdiği alan çizilir
    await runPoppler('pdftoppm', [...fmt, '-cropbox', '-r', String(dpi), ...range, file, path.join(dir, 'p')], { timeout: 120_000 });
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
  const wb = await openXlsx(await readFile(file));
  const rows = (wb.sheets[0]?.rows ?? []).slice(0, maxRows);
  return { sheetCount: wb.sheets.length, rows: rows.map((r) => r.map((v) => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)))) };
}
