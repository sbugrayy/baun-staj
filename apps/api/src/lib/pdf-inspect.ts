import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Sayfanın bu oranından fazlasını kaplayan resim, taranmış sayfanın kendisidir. */
const FULL_PAGE_COVERAGE = 0.6;
/** Daha küçük resimler (çizgi, nokta, maske artığı) dikkate alınmaz. */
const MIN_OVERLAY_PX = 24;

export interface PdfImageInfo {
  page: number;
  width: number;
  height: number;
  /** Resmin sayfada kapladığı alan / sayfa alanı (ppi bilgisinden). */
  coverage: number;
  sha256: string;
}

/**
 * Denetim kurallarındaki "Model ve PDF incelemesi" (madde 19, 20, 22) için PDF'in iç yapısı.
 * Islak imza/kaşe ancak kâğıt taranarak (ya da fotoğrafı çekilerek) gelebilir; bu yüzden
 * taranmamış (bilgisayarda üretilmiş) PDF'te ıslak imza olamaz. Taranmış sayfanın üzerine
 * ayrıca eklenmiş resimler "resim olarak yapıştırılmış" kaşe/imza belirtisidir.
 */
export interface PdfInspection {
  pages: number;
  /** Tamamını kaplayan bir resim taşıyan (taranmış) sayfa sayısı. */
  scannedPages: number;
  /** Sayfa resminin dışında ayrıca eklenmiş resimler. */
  overlayImages: PdfImageInfo[];
  /** overlayImages içinden başka başvurularda birebir bulunanlar (sha256 → başvuru sayısı). */
  duplicates: { sha256: string; otherApplications: number }[];
}

function parsePageSizes(info: string): Map<number, { w: number; h: number }> {
  const sizes = new Map<number, { w: number; h: number }>();
  for (const m of info.matchAll(/^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/gm)) {
    sizes.set(Number(m[1]), { w: Number(m[2]), h: Number(m[3]) });
  }
  return sizes;
}

interface ListRow {
  page: number;
  num: number;
  type: string;
  width: number;
  height: number;
  xppi: number;
  yppi: number;
}

/** `pdfimages -list` çıktısını satırlara çevirir. */
export function parseImageList(out: string): ListRow[] {
  const rows: ListRow[] = [];
  for (const line of out.split('\n').slice(2)) {
    const c = line.trim().split(/\s+/);
    if (c.length < 14) continue;
    rows.push({
      page: Number(c[0]),
      num: Number(c[1]),
      type: c[2]!,
      width: Number(c[3]),
      height: Number(c[4]),
      xppi: Number(c[12]),
      yppi: Number(c[13]),
    });
  }
  return rows;
}

/** PDF'i poppler araçlarıyla inceler (pdfinfo, pdfimages). Okunamazsa null döner. */
export async function inspectPdf(file: string, maxPages = 3): Promise<Omit<PdfInspection, 'duplicates'> | null> {
  let info: string;
  let list: string;
  try {
    info = (await run('pdfinfo', ['-f', '1', '-l', String(maxPages), file], { timeout: 15_000 })).stdout;
    list = (await run('pdfimages', ['-list', '-f', '1', '-l', String(maxPages), file], { timeout: 15_000 })).stdout;
  } catch {
    return null;
  }
  const pages = Math.min(Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? 0), maxPages);
  const sizes = parsePageSizes(info);
  const rows = parseImageList(list).filter((r) => r.type === 'image');

  const dir = await mkdtemp(path.join(tmpdir(), 'staj-img-'));
  const hashes = new Map<number, string>();
  try {
    if (rows.length) {
      await run('pdfimages', ['-png', '-f', '1', '-l', String(maxPages), file, path.join(dir, 'i')], { timeout: 30_000 });
      for (const r of rows) {
        try {
          const buf = await readFile(path.join(dir, `i-${String(r.num).padStart(3, '0')}.png`));
          hashes.set(r.num, createHash('sha256').update(buf).digest('hex'));
        } catch {
          /* resim çıkarılamadı */
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const scanned = new Set<number>();
  const overlayImages: PdfImageInfo[] = [];
  for (const r of rows) {
    const size = sizes.get(r.page);
    const coverage =
      size && r.xppi > 0 && r.yppi > 0 ? ((r.width / r.xppi) * 72 * ((r.height / r.yppi) * 72)) / (size.w * size.h) : 0;
    if (coverage >= FULL_PAGE_COVERAGE) {
      scanned.add(r.page);
      continue;
    }
    if (r.width < MIN_OVERLAY_PX || r.height < MIN_OVERLAY_PX) continue;
    overlayImages.push({ page: r.page, width: r.width, height: r.height, coverage: Math.round(coverage * 1000) / 1000, sha256: hashes.get(r.num) ?? '' });
  }
  return { pages, scannedPages: scanned.size, overlayImages };
}

/** Model istemine eklenen, insan okunur PDF bulguları. */
export function describeInspection(p: PdfInspection): string[] {
  const lines: string[] = [];
  if (p.scannedPages === 0)
    lines.push('PDF taranmış bir kâğıt değil, bilgisayarda üretilmiş (sayfayı kaplayan tarama resmi yok). Böyle bir belgede ıslak imza ya da ıslak kaşe olamaz.');
  else lines.push(`PDF taranmış: ${p.scannedPages}/${p.pages} sayfa tarama resmi taşıyor.`);
  if (p.overlayImages.length)
    lines.push(
      `PDF içinde sayfa resminden ayrı eklenmiş ${p.overlayImages.length} resim var (${p.overlayImages
        .map((i) => `s.${i.page} ${i.width}×${i.height}px`)
        .join(', ')}). Kaşe ya da imza resim olarak yapıştırılmış olabilir; görüntüde bu resimlerin nerede olduğuna bak.`,
    );
  if (p.duplicates.length)
    lines.push(`Bu ayrı resimlerden ${p.duplicates.length} tanesi başka başvuruların belgelerinde birebir aynı bulunuyor.`);
  return lines;
}
