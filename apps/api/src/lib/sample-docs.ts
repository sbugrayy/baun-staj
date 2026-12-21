import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { addDays, type ApplicationForm, gunAdi, trDate } from '@baun-staj/shared';
import * as fontkitModule from '@pdf-lib/fontkit';
import { degrees, PDFDocument, type PDFFont, type PDFPage, rgb } from 'pdf-lib';

const run = promisify(execFile);

/** A4 dikey sayfa boyutları (pt). */
const PAGE_W = 595;
const PAGE_H = 842;

const BLACK = rgb(0, 0, 0);
const DARK_GRAY = rgb(0.22, 0.22, 0.24);
const MUTED_GRAY = rgb(0.45, 0.45, 0.48);
const LIGHT_GRAY = rgb(0.58, 0.58, 0.6);
const BORDER_COLOR = rgb(0.2, 0.2, 0.22);
const INK_BLUE = rgb(0.114, 0.184, 0.541); // #1d2f8a el yazısı taklidi
const SIG_BLUE = rgb(0.08, 0.18, 0.58); // mavi imza mürekkebi
const STAMP_PURPLE = rgb(0.24, 0.16, 0.56); // mor-mavi kaşe
const BAU_LIGHT_BLUE = rgb(0.165, 0.659, 0.878); // #2aa8e0 kapak şeridi
const BAU_NAVY = rgb(0.07, 0.22, 0.42);
const SCAN_BG = rgb(0.914, 0.914, 0.902); // #e9e9e6 tarama zemini

const DISCLAIMER = 'Örnek veri: gerçek kişi ve kurumla ilgisi yoktur.';

type PdfFontkit = Parameters<PDFDocument['registerFontkit']>[0];

function resolveFontkit(): PdfFontkit {
  const mod = fontkitModule as unknown as { create?: unknown; default?: { create?: unknown } };
  if (typeof mod.create === 'function') return mod as unknown as PdfFontkit;
  if (mod.default && typeof mod.default.create === 'function') return mod.default as unknown as PdfFontkit;
  throw new Error('@pdf-lib/fontkit yüklenemedi');
}

const fontkit = resolveFontkit();

let fontBytesCache: { regular: Buffer; bold: Buffer } | null = null;

/** Yukarı doğru çıkarak apps/api/assets/fonts/Roboto-Regular.ttf dizinini bulur (src/ ve dist/ uyumlu). */
function findFontsDir(): string {
  let dir = path.resolve(fileURLToPath(new URL('.', import.meta.url)));
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'assets', 'fonts');
    if (existsSync(path.join(candidate, 'Roboto-Regular.ttf'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const fallback of [
    path.resolve(process.cwd(), 'assets', 'fonts'),
    path.resolve(process.cwd(), 'apps', 'api', 'assets', 'fonts'),
  ]) {
    if (existsSync(path.join(fallback, 'Roboto-Regular.ttf'))) return fallback;
  }
  throw new Error('Roboto yazı tipi dosyaları bulunamadı (assets/fonts/Roboto-Regular.ttf)');
}

async function loadFontBytes(): Promise<{ regular: Buffer; bold: Buffer }> {
  if (fontBytesCache) return fontBytesCache;
  const dir = findFontsDir();
  const [regular, bold] = await Promise.all([
    readFile(path.join(dir, 'Roboto-Regular.ttf')),
    readFile(path.join(dir, 'Roboto-Bold.ttf')),
  ]);
  fontBytesCache = { regular, bold };
  return fontBytesCache;
}

export async function createDoc(): Promise<{ pdf: PDFDocument; regular: PDFFont; bold: PDFFont }> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const bytes = await loadFontBytes();
  const regular = await pdf.embedFont(bytes.regular, { subset: true });
  const bold = await pdf.embedFont(bytes.bold, { subset: true });
  return { pdf, regular, bold };
}

/** Sabit tohumlu deterministik karma (FNV-1a). */
function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

/** Deterministik basit LCG üreteci (Math.random kullanılmaz). */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** YYYY-AA-GG -> GG-AA-YYYY */
function trDateDash(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

/** Metni genişliğe göre kelime kelime sarar; taşan tek kelimeleri karakter karakter böler. */
export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const test = cur ? `${cur} ${word}` : word;
    if (font.widthOfTextAtSize(test, size) <= maxWidth) {
      cur = test;
      continue;
    }
    if (cur) {
      lines.push(cur);
      cur = '';
    }
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      cur = word;
    } else {
      let chunk = '';
      for (const ch of word) {
        if (chunk && font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      cur = chunk;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Satırı genişliğe sığacak biçimde keser ve sonuna '…' ekler. */
function truncateWithEllipsis(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const ellipsis = '…';
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let out = text.trimEnd();
  while (out.length > 1 && font.widthOfTextAtSize(`${out}${ellipsis}`, size) > maxWidth) {
    out = out.slice(0, -1).trimEnd();
  }
  return `${out}${ellipsis}`;
}

/** İki yana yaslı (son satır sola yaslı) paragraf çizer; sonraki y konumunu döndürür. */
export function drawJustifiedParagraph(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    maxWidth: number;
    font: PDFFont;
    size: number;
    lineHeight: number;
    color?: ReturnType<typeof rgb>;
    handwritten?: boolean;
    seedKey?: string;
    minY?: number;
  },
): { nextY: number; truncated: boolean } {
  const lines = wrapText(text, opts.font, opts.size, opts.maxWidth);
  const color = opts.color ?? (opts.handwritten ? INK_BLUE : BLACK);
  const rng = makeRng(hashSeed(opts.seedKey ?? text));
  let y = opts.y;
  let truncated = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const isLast = i === lines.length - 1;
    if (opts.minY !== undefined && y - opts.lineHeight < opts.minY && !isLast) {
      const clipped = truncateWithEllipsis(line, opts.font, opts.size, opts.maxWidth);
      page.drawText(clipped, {
        x: opts.x,
        y,
        font: opts.font,
        size: opts.size,
        color,
        ...(opts.handwritten ? { xSkew: degrees(11 + rng() * 2), rotate: degrees((rng() - 0.5) * 1.0) } : {}),
      });
      y -= opts.lineHeight;
      truncated = true;
      break;
    }

    const words = line.split(' ');
    const lineW = opts.font.widthOfTextAtSize(line, opts.size);
    const extra = opts.maxWidth - lineW;
    if (!opts.handwritten && !isLast && words.length >= 2 && extra > 0 && extra <= opts.maxWidth * 0.35) {
      const gap = opts.font.widthOfTextAtSize(' ', opts.size) + extra / (words.length - 1);
      let cx = opts.x;
      for (const w of words) {
        page.drawText(w, { x: cx, y, font: opts.font, size: opts.size, color });
        cx += opts.font.widthOfTextAtSize(w, opts.size) + gap;
      }
    } else {
      page.drawText(line, {
        x: opts.x,
        y,
        font: opts.font,
        size: opts.size,
        color,
        ...(opts.handwritten ? { xSkew: degrees(11 + rng() * 2), rotate: degrees((rng() - 0.5) * 1.0) } : {}),
      });
    }
    y -= opts.lineHeight;
  }
  return { nextY: y, truncated };
}

/** Form değerini dijital (siyah) ya da el yazısı taklidi (koyu mavi, eğik, hafif açılı) yazar. */
function drawFieldValue(
  page: PDFPage,
  text: string,
  opts: {
    x: number;
    y: number;
    maxWidth: number;
    font: PDFFont;
    size: number;
    lineHeight?: number;
    maxLines?: number;
    handwritten?: boolean;
    seedKey?: string;
  },
): void {
  const lh = opts.lineHeight ?? opts.size + 2.5;
  const maxLines = opts.maxLines ?? 2;
  const wrapped = wrapText(text, opts.font, opts.size, opts.maxWidth);
  const shown = wrapped.slice(0, maxLines);
  if (wrapped.length > maxLines && shown.length > 0) {
    shown[shown.length - 1] = truncateWithEllipsis(shown[shown.length - 1]!, opts.font, opts.size, opts.maxWidth);
  }
  const rng = makeRng(hashSeed(opts.seedKey ?? text));
  const color = opts.handwritten ? INK_BLUE : BLACK;
  shown.forEach((line, idx) => {
    page.drawText(line, {
      x: opts.x,
      y: opts.y - idx * lh,
      font: opts.font,
      size: opts.size,
      color,
      ...(opts.handwritten
        ? {
            xSkew: degrees(11.5 + rng() * 1.8),
            rotate: degrees((rng() - 0.5) * 1.4),
          }
        : {}),
    });
  });
}

/** Ortalanmış metin çizer; istenirse altı çizilir. */
export function drawCentered(
  page: PDFPage,
  text: string,
  cx: number,
  y: number,
  font: PDFFont,
  size: number,
  opts: { color?: ReturnType<typeof rgb>; underline?: boolean } = {},
): void {
  const w = font.widthOfTextAtSize(text, size);
  const x = cx - w / 2;
  const color = opts.color ?? BLACK;
  page.drawText(text, { x, y, font, size, color });
  if (opts.underline) {
    page.drawLine({
      start: { x, y: y - 1.8 },
      end: { x: x + w, y: y - 1.8 },
      thickness: 0.8,
      color,
    });
  }
}

/** Sayfanın en altında açık gri örnek veri uyarısını çizer. */
export function drawDisclaimer(page: PDFPage, regular: PDFFont, y = 16): void {
  drawCentered(page, DISCLAIMER, PAGE_W / 2, y, regular, 7, { color: LIGHT_GRAY });
}

/** Yuvarlak BAÜ 1992 amblemi çizer. */
function drawEmblem(page: PDFPage, bold: PDFFont, regular: PDFFont, cx: number, cy: number, radius: number): void {
  page.drawCircle({
    x: cx,
    y: cy,
    size: radius,
    color: rgb(0.96, 0.985, 1),
    borderColor: BAU_NAVY,
    borderWidth: 1.6,
  });
  page.drawCircle({
    x: cx,
    y: cy,
    size: radius * 0.82,
    borderColor: BAU_LIGHT_BLUE,
    borderWidth: 0.9,
  });
  drawCentered(page, 'BAÜ', cx, cy + radius * 0.08, bold, radius * 0.42, { color: BAU_NAVY });
  drawCentered(page, '1992', cx, cy - radius * 0.36, regular, radius * 0.27, { color: BAU_NAVY });
}

/** İsimden türetilmiş sabit, mavi el yazısı benzeri imza karalaması çizer. */
function drawSignature(page: PDFPage, name: string, x: number, y: number, scale = 0.85): void {
  const rng = makeRng(hashSeed(`sig:${name}`));
  const p = (min: number, max: number) => (min + rng() * (max - min)).toFixed(1);
  // 3 eğriden oluşan doğal görünümlü imza yolu (SVG y ekseni aşağı yönlüdür)
  const stroke1 = `M 2,${p(14, 19)} C ${p(6, 12)},${p(1, 5)} ${p(16, 24)},${p(0, 4)} ${p(18, 25)},${p(12, 17)} C ${p(22, 29)},${p(20, 24)} ${p(32, 38)},${p(3, 8)} ${p(40, 46)},${p(10, 15)}`;
  const stroke2 = `M ${p(34, 42)},${p(14, 18)} Q ${p(48, 54)},${p(2, 7)} ${p(56, 63)},${p(13, 17)} C ${p(62, 68)},${p(20, 23)} ${p(70, 76)},${p(5, 10)} ${p(82, 90)},${p(11, 15)}`;
  const stroke3 = `M ${p(8, 16)},${p(21, 24)} Q ${p(40, 52)},${p(16, 20)} ${p(76, 88)},${p(20, 23)}`;

  for (const [idx, d] of [stroke1, stroke2, stroke3].entries()) {
    page.drawSvgPath(d, {
      x,
      y,
      scale,
      borderColor: SIG_BLUE,
      borderWidth: idx === 2 ? 0.95 : 1.35,
      borderOpacity: 0.9,
    });
  }
}

/** Mor-mavi, hafif döndürülmüş kenarlıklı işyeri kaşesi çizer (dolgu yok). */
function drawStamp(
  page: PDFPage,
  bold: PDFFont,
  regular: PDFFont,
  info: { companyName: string; address: string; taxOffice: string; vkn: string; phone?: string },
  cx: number,
  cy: number,
  opts: { width?: number; height?: number; seedKey?: string } = {},
): void {
  const w = opts.width ?? 144;
  const h = opts.height ?? 50;
  const rng = makeRng(hashSeed(opts.seedKey ?? `stamp:${info.companyName}:${info.vkn}`));
  const angleDeg = (rng() > 0.5 ? 1 : -1) * (2.5 + rng() * 3.0);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Merkezi (cx, cy) olacak şekilde yerel (lx, ly) noktasını dünya koordinatına çevir
  const toWorld = (lx: number, ly: number) => ({
    x: cx + lx * cos - ly * sin,
    y: cy + lx * sin + ly * cos,
  });

  const outerCorner = toWorld(-w / 2, -h / 2);
  page.drawRectangle({
    x: outerCorner.x,
    y: outerCorner.y,
    width: w,
    height: h,
    rotate: degrees(angleDeg),
    borderColor: STAMP_PURPLE,
    borderWidth: 1.2,
    borderOpacity: 0.8,
  });

  const inset = 2.4;
  const innerCorner = toWorld(-(w - inset * 2) / 2, -(h - inset * 2) / 2);
  page.drawRectangle({
    x: innerCorner.x,
    y: innerCorner.y,
    width: w - inset * 2,
    height: h - inset * 2,
    rotate: degrees(angleDeg),
    borderColor: STAMP_PURPLE,
    borderWidth: 0.5,
    borderOpacity: 0.72,
  });

  const innerW = w - 12;
  const titleLines = wrapText(info.companyName.toLocaleUpperCase('tr-TR'), bold, 6.2, innerW).slice(0, 2);
  const shortAddr = truncateWithEllipsis(info.address, regular, 5.4, innerW);
  const taxLine = truncateWithEllipsis(`V.D.: ${info.taxOffice}  V.No: ${info.vkn}`, regular, 5.4, innerW);
  const lines: { text: string; font: PDFFont; size: number }[] = [
    ...titleLines.map((t) => ({ text: t, font: bold, size: 6.2 })),
    { text: shortAddr, font: regular, size: 5.4 },
    { text: taxLine, font: regular, size: 5.4 },
  ];
  if (info.phone && lines.length <= 4) {
    lines.push({ text: truncateWithEllipsis(`Tel: ${info.phone}`, regular, 5.4, innerW), font: regular, size: 5.4 });
  }

  const lineStep = Math.min(8.4, (h - 10) / Math.max(lines.length, 1));
  const totalH = (lines.length - 1) * lineStep;
  lines.forEach((l, i) => {
    const tw = l.font.widthOfTextAtSize(l.text, l.size);
    const ly = totalH / 2 - i * lineStep - l.size * 0.35;
    const pos = toWorld(-tw / 2, ly);
    page.drawText(l.text, {
      x: pos.x,
      y: pos.y,
      font: l.font,
      size: l.size,
      color: STAMP_PURPLE,
      opacity: 0.82,
      rotate: degrees(angleDeg),
    });
  });
}

/** Kenarlıklı dikdörtgen kutu çizer. */
export function drawBox(page: PDFPage, x: number, y: number, w: number, h: number, fill?: ReturnType<typeof rgb>): void {
  page.drawRectangle({
    x,
    y,
    width: w,
    height: h,
    borderColor: BORDER_COLOR,
    borderWidth: 0.7,
    ...(fill ? { color: fill } : {}),
  });
}

export interface Ek1Data {
  kind: 'ek1' | 'ek1a';
  form: ApplicationForm;
  company: {
    address: string;
    staff: number;
    phone: string;
    email?: string;
    activity?: string;
    engineers?: string;
    taxOffice: string;
    vkn: string;
  };
  employer: {
    name: string;
    title: string;
    email: string;
    phone: string;
  };
  previousDays?: string;
}

export interface LogbookData {
  form: ApplicationForm;
  supervisor: string;
  advisor: string;
  entries: { date: string; lines: string[] }[];
  company?: {
    address: string;
    taxOffice: string;
    vkn: string;
    phone?: string;
  };
}

export interface EvaluationData {
  form: ApplicationForm;
  supervisor: string;
  supervisorTitle: string;
  grades: [string, string, string, string, string];
  attendedDays: number;
  absentDays: number;
  result: 'olumlu' | 'olumsuz';
  stamped: boolean;
  topic: string;
  sections: string;
  company?: {
    address: string;
    taxOffice: string;
    vkn: string;
    phone?: string;
  };
}

export interface DocRenderOptions {
  handwritten?: boolean;
}

/**
 * EK-1 (Yaz stajı, KDYS.FR.0296) veya EK-1A (Dönem içi staj, KDYS.FR.0297)
 * Zorunlu Staj Kabul Formu PDF'i üretir.
 */
export async function ek1Pdf(d: Ek1Data, opts: DocRenderOptions = {}): Promise<Buffer> {
  const { pdf, regular, bold } = await createDoc();
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  const hw = !!opts.handwritten;
  const f = d.form;
  const isEk1a = d.kind === 'ek1a';

  const left = 36;
  const contentW = PAGE_W - left * 2; // 523 pt

  // 1) Üst 4 sütunlu başlık tablosu
  const headerH = 68;
  const headerTop = 816;
  const headerY = headerTop - headerH; // 748
  const logoW = 64;
  const metaLabelW = 76;
  const metaValW = 68;
  const metaW = metaLabelW + metaValW;
  const titleW = contentW - logoW - metaW;

  drawBox(page, left, headerY, logoW, headerH);
  drawEmblem(page, bold, regular, left + logoW / 2, headerY + headerH / 2, 24);

  drawBox(page, left + logoW, headerY, titleW, headerH);
  const titleCx = left + logoW + titleW / 2;
  drawCentered(page, 'T.C.', titleCx, headerTop - 15, bold, 9.5);
  drawCentered(page, 'BALIKESİR ÜNİVERSİTESİ', titleCx, headerTop - 29, bold, 10.5);
  drawCentered(page, 'MÜHENDİSLİK FAKÜLTESİ', titleCx, headerTop - 43, bold, 10);
  drawCentered(
    page,
    isEk1a ? 'ZORUNLU STAJ KABUL FORMU (Dönem içi staj)' : 'ZORUNLU STAJ KABUL FORMU (Yaz stajı)',
    titleCx,
    headerTop - 58,
    bold,
    9.2,
  );

  const metaRows: [string, string][] = [
    ['Doküman No', isEk1a ? 'KDYS.FR.0297' : 'KDYS.FR.0296'],
    ['İlk Yayın Tarihi', '19.03.2025'],
    ['Revizyon Tarihi', ''],
    ['Revizyon No', '00'],
    ['Sayfa No', '1/1'],
  ];
  const metaRowH = headerH / metaRows.length;
  const metaX = left + logoW + titleW;
  metaRows.forEach(([k, v], i) => {
    const ry = headerTop - (i + 1) * metaRowH;
    drawBox(page, metaX, ry, metaLabelW, metaRowH);
    drawBox(page, metaX + metaLabelW, ry, metaValW, metaRowH);
    page.drawText(k, { x: metaX + 3, y: ry + 4, font: bold, size: 6.8, color: BLACK });
    if (v) page.drawText(v, { x: metaX + metaLabelW + 4, y: ry + 4, font: regular, size: 6.8, color: BLACK });
  });

  // Sağda EK-1 / EK-1A ve ortada İLGİLİ MAKAMA
  const ekLabel = isEk1a ? 'EK-1A' : 'EK-1';
  const ekW = bold.widthOfTextAtSize(ekLabel, 9.5);
  page.drawText(ekLabel, { x: left + contentW - ekW, y: headerY - 13, font: bold, size: 9.5, color: BLACK });
  drawCentered(page, 'İLGİLİ MAKAMA', PAGE_W / 2, headerY - 22, bold, 9.5);

  // İki yana yaslı açıklama paragrafları
  const p1 =
    'Bilgisayar Mühendisliği Bölümünde öğrenim gören aşağıda kimlik bilgileri verilen öğrencimizin mezun olabilmesi için staj yapma zorunluluğu vardır. İş kazası ve meslek hastalığı risklerine karşı 6111 ve 5510 sayılı yasa gereğince öğrencimizin staj yapacağı gün sayısı kadar SGK primleri Fakültemizce yatırılacaktır.';
  const p2 =
    'Kurumunuzca/İşletmenizce öğrencimize staj süresince göstereceğiniz ilgi için teşekkür eder çalışmalarında başarılar dilerim.';

  const r1 = drawJustifiedParagraph(page, p1, {
    x: left,
    y: headerY - 36,
    maxWidth: contentW,
    font: regular,
    size: 8.1,
    lineHeight: 10.5,
  });
  const r2 = drawJustifiedParagraph(page, p2, {
    x: left,
    y: r1.nextY - 3,
    maxWidth: contentW,
    font: regular,
    size: 8.1,
    lineHeight: 10.5,
  });

  // 2) ÖĞRENCİNİN bölümü
  let cursorY = r2.nextY - 8;
  drawCentered(page, 'ÖĞRENCİNİN', PAGE_W / 2, cursorY, bold, 9, { underline: true });
  cursorY -= 8;

  const stuLeftW = 278;
  const stuLabelW = 126;
  const stuValW = stuLeftW - stuLabelW;
  const stuRightW = contentW - stuLeftW;
  const stuRowH = 19;
  const stuRows: [string, string][] = [
    ['T.C. Kimlik No/ Uyruğu', `${f.nationalId} / T.C.`],
    ['Adı Soyadı', f.fullName],
    ['Doğum Tarihi (Gün-Ay-Yıl)', trDateDash(f.birthDate)],
    ['Öğrenci Numarası', f.studentNo],
  ];
  stuRows.forEach(([label, val], i) => {
    const ry = cursorY - (i + 1) * stuRowH;
    drawBox(page, left, ry, stuLabelW, stuRowH);
    drawBox(page, left + stuLabelW, ry, stuValW, stuRowH);
    page.drawText(label, { x: left + 4, y: ry + 6, font: bold, size: 7.4, color: BLACK });
    drawFieldValue(page, val, {
      x: left + stuLabelW + 5,
      y: ry + 6,
      maxWidth: stuValW - 8,
      font: regular,
      size: 8.2,
      maxLines: 1,
      handwritten: hw,
      seedKey: `stu:${i}:${val}`,
    });
  });

  // Sağ yarı: Daha önce kabul edilen stajlar + E-Posta / Telefon
  const prevBoxH = stuRowH * 2;
  const prevBoxY = cursorY - prevBoxH;
  drawBox(page, left + stuLeftW, prevBoxY, stuRightW, prevBoxH);
  page.drawText('Daha Önce kabul edilen Staj Gün Sayıları Ve Türleri', {
    x: left + stuLeftW + 4,
    y: cursorY - 11,
    font: bold,
    size: 7.2,
    color: BLACK,
  });
  const prevText = d.previousDays ?? (f.internshipNo === 'II' ? 'Staj-I: 20 iş günü (Yaz)' : 'Yok');
  drawFieldValue(page, prevText, {
    x: left + stuLeftW + 6,
    y: prevBoxY + 11,
    maxWidth: stuRightW - 10,
    font: regular,
    size: 8,
    maxLines: 1,
    handwritten: hw,
    seedKey: `prev:${prevText}`,
  });

  const contactBoxH = stuRowH * 2;
  const contactBoxY = prevBoxY - contactBoxH;
  drawBox(page, left + stuLeftW, contactBoxY, stuRightW, contactBoxH);
  page.drawText('E-Posta Adresi /Telefon No', {
    x: left + stuLeftW + 4,
    y: prevBoxY - 11,
    font: bold,
    size: 7.2,
    color: BLACK,
  });
  drawFieldValue(page, `${f.email} / ${f.phone}`, {
    x: left + stuLeftW + 6,
    y: contactBoxY + 15,
    maxWidth: stuRightW - 10,
    font: regular,
    size: 7.6,
    lineHeight: 9.5,
    maxLines: 2,
    handwritten: hw,
    seedKey: `contact:${f.email}`,
  });

  cursorY = contactBoxY - 15;

  // 3) STAJ YAPILAN YERİN bölümü
  drawCentered(page, 'STAJ YAPILAN YERİN', PAGE_W / 2, cursorY, bold, 9, { underline: true });
  cursorY -= 8;

  const compLeftW = 268;
  const compLabelW = 104;
  const compValW = compLeftW - compLabelW;
  const compRightW = contentW - compLeftW;
  const compRLabelW = 148;
  const compRValW = compRightW - compRLabelW;

  const compLeftRows: [string, string, number][] = [
    ['Adı', f.companyName, 22],
    ['Adresi', d.company.address, 22],
    ['Faaliyet Alanı', d.company.activity ?? 'Yazılım ve Bilişim Teknolojileri', 22],
    ['Telefon No', d.company.phone, 17],
    ['Faks No', '-', 14],
    ['E-Posta Adresi', d.company.email ?? 'info@ornekfirma.invalid', 16],
    ['Çalışan Sayısı', String(d.company.staff), 17],
    ['Mühendis Sayısı (Alan belirtilmeli)', d.company.engineers ?? '6 (Bilgisayar Mühendisi)', 24],
  ];
  // Toplam yükseklik: 22+22+22+17+14+16+17+24 = 154 pt
  let ly = cursorY;
  compLeftRows.forEach(([label, val, rh], i) => {
    ly -= rh;
    drawBox(page, left, ly, compLabelW, rh);
    drawBox(page, left + compLabelW, ly, compValW, rh);
    const labelLines = wrapText(label, bold, 7.1, compLabelW - 6);
    const labelStartY = ly + rh - (labelLines.length === 1 ? (rh + 6) / 2 : 9.5);
    labelLines.slice(0, 2).forEach((ll, li) => {
      page.drawText(ll, { x: left + 3.5, y: labelStartY - li * 8.5, font: bold, size: 7.1, color: BLACK });
    });
    const valLines = wrapText(val, regular, 7.8, compValW - 8);
    const valY = ly + rh - (valLines.length <= 1 ? (rh + 6) / 2 : 9.5);
    drawFieldValue(page, val, {
      x: left + compLabelW + 4,
      y: valY,
      maxWidth: compValW - 8,
      font: regular,
      size: 7.8,
      lineHeight: 9.2,
      maxLines: 2,
      handwritten: hw,
      seedKey: `cl:${i}:${val}`,
    });
  });

  const stajTurVal = `Staj-${f.internshipNo} (${isEk1a ? 'Dönem içi' : 'Yaz'}) — ${f.declaredDays} iş günü`;
  const compRightRows: [string, string, number][] = [
    ['Yurtdışı Stajımı? (E/H) (E İse Öğrenci Kendi İmkanlarıyla SGK Yaptırır)', f.isAbroad ? 'E' : 'H', 36],
    ['Staj Başlama Tarihi', trDate(f.startDate), 21],
    ['Staj Bitiş Tarihi', trDate(f.endDate), 21],
    ['Yapacağı Staj Türü ve Gün Sayısı', stajTurVal, 30],
    ['Cumartesi günü Çalışıyor mu? (E / H)', f.saturdayIncluded ? 'E' : 'H', 23],
    ['Ücret Alıyor mu? (E / H) - (**)', f.isPaid ? 'E' : 'H', 23],
  ];
  // Toplam yükseklik: 36+21+21+30+23+23 = 154 pt
  let ry = cursorY;
  const rightX = left + compLeftW;
  compRightRows.forEach(([label, val, rh], i) => {
    ry -= rh;
    drawBox(page, rightX, ry, compRLabelW, rh);
    drawBox(page, rightX + compRLabelW, ry, compRValW, rh);
    const labelLines = wrapText(label, bold, 6.8, compRLabelW - 6).slice(0, 4);
    const lStep = 8.2;
    const blockH = (labelLines.length - 1) * lStep;
    const startY = ry + rh / 2 + blockH / 2 - 2.5;
    labelLines.forEach((ll, li) => {
      page.drawText(ll, { x: rightX + 3.5, y: startY - li * lStep, font: bold, size: 6.8, color: BLACK });
    });
    const valLines = wrapText(val, regular, 7.8, compRValW - 8);
    const valY = ry + rh - (valLines.length <= 1 ? (rh + 6) / 2 : 10);
    drawFieldValue(page, val, {
      x: rightX + compRLabelW + 4,
      y: valY,
      maxWidth: compRValW - 8,
      font: regular,
      size: 7.8,
      lineHeight: 9.2,
      maxLines: 2,
      handwritten: hw,
      seedKey: `cr:${i}:${val}`,
    });
  });

  cursorY = ly - 15;

  // 4) İŞVEREN VEYA YETKİLİSİNİN bölümü
  drawCentered(page, 'İŞVEREN VEYA YETKİLİSİNİN', PAGE_W / 2, cursorY, bold, 9, { underline: true });
  cursorY -= 8;

  const empLeftW = 323;
  const empLabelW = 104;
  const empValW = empLeftW - empLabelW;
  const empStampW = contentW - empLeftW;
  const empRowH = 20;
  const empRows: [string, string][] = [
    ['Adı Soyadı', d.employer.name],
    ['Görev Unvanı', d.employer.title],
    ['E-Posta adresi', d.employer.email],
    ['Telefon No', d.employer.phone],
  ];
  empRows.forEach(([label, val], i) => {
    const rowY = cursorY - (i + 1) * empRowH;
    drawBox(page, left, rowY, empLabelW, empRowH);
    drawBox(page, left + empLabelW, rowY, empValW, empRowH);
    page.drawText(label, { x: left + 4, y: rowY + 6.5, font: bold, size: 7.4, color: BLACK });
    drawFieldValue(page, val, {
      x: left + empLabelW + 5,
      y: rowY + 6.5,
      maxWidth: empValW - 10,
      font: regular,
      size: 8,
      maxLines: 1,
      handwritten: hw,
      seedKey: `emp:${i}:${val}`,
    });
  });

  const empBoxH = empRowH * empRows.length;
  const empBoxY = cursorY - empBoxH;
  const stampBoxX = left + empLeftW;
  drawBox(page, stampBoxX, empBoxY, empStampW, empBoxH);
  drawCentered(page, 'İmza / Kaşe', stampBoxX + empStampW / 2, cursorY - 11, bold, 7.6);
  drawStamp(
    page,
    bold,
    regular,
    {
      companyName: f.companyName,
      address: d.company.address,
      taxOffice: d.company.taxOffice,
      vkn: d.company.vkn,
      phone: d.company.phone,
    },
    stampBoxX + empStampW * 0.56,
    empBoxY + 34,
    { width: 138, height: 48, seedKey: `ek1-stamp:${f.studentNo}` },
  );
  drawSignature(page, d.employer.name, stampBoxX + 14, empBoxY + 52, 0.82);

  cursorY = empBoxY - 10;

  // 5) ÖĞRENCİNİN ONAYI ve BÖLÜM STAJ KOMİSYON YETKİLİSİ ONAYI kutuları
  const approvalH = 142;
  const approvalY = cursorY - approvalH;
  const apprLeftW = 286;
  const apprRightW = contentW - apprLeftW;

  drawBox(page, left, approvalY, apprLeftW, approvalH);
  drawCentered(page, 'ÖĞRENCİNİN ONAYI', left + apprLeftW / 2, cursorY - 12, bold, 8);
  const pledge =
    'Stajımın başlangıç ve bitiş tarihlerinin değişmesi veya stajdan vazgeçmem halinde vb. en az (5) gün önceden dilekçe ile ilgili Fakülteye bilgi vereceğimi, aksi halde 5510 sayılı kanun gereği doğacak cezai yükümlülükleri kabul ettiğimi taahhüt ederim. Belge üzerindeki bilgilerin doğru olduğunu bildirir, staj yapacağım firmanın iş yeri kurallarına uyacağımı, öğrencilik sıfatına yakışmayan hiçbir eylem ve fiilde bulunmayacağımı, üniversitem ve fakülte adına iyi bir çalışma sergileyeceğimi arz ederim.';
  const pledgeEnd = drawJustifiedParagraph(page, pledge, {
    x: left + 6,
    y: cursorY - 24,
    maxWidth: apprLeftW - 12,
    font: regular,
    size: 6.4,
    lineHeight: 8.2,
  });

  const signDate = trDate(addDays(f.startDate, -25));
  const dateRowY = Math.min(pledgeEnd.nextY - 6, approvalY + 42);
  page.drawText('Tarih:', { x: left + 8, y: dateRowY, font: bold, size: 7.5, color: BLACK });
  drawFieldValue(page, signDate, {
    x: left + 38,
    y: dateRowY,
    maxWidth: 90,
    font: regular,
    size: 7.8,
    maxLines: 1,
    handwritten: hw,
    seedKey: `stu-date:${f.studentNo}`,
  });
  page.drawText('İmza:', { x: left + 8, y: approvalY + 18, font: bold, size: 7.5, color: BLACK });
  drawSignature(page, f.fullName, left + 42, approvalY + 34, 0.78);

  const commX = left + apprLeftW;
  drawBox(page, commX, approvalY, apprRightW, approvalH);
  drawCentered(page, 'BÖLÜM STAJ KOMİSYON YETKİLİSİ ONAYI', commX + apprRightW / 2, cursorY - 12, bold, 7.6);
  const commFields = ['Adı:', 'Soyadı:', 'Tarih:', 'İmza:'];
  commFields.forEach((lbl, idx) => {
    const fy = cursorY - 36 - idx * 24;
    page.drawText(lbl, { x: commX + 10, y: fy, font: bold, size: 7.8, color: BLACK });
    page.drawLine({
      start: { x: commX + 52, y: fy - 2 },
      end: { x: commX + apprRightW - 12, y: fy - 2 },
      thickness: 0.4,
      color: MUTED_GRAY,
      dashArray: [2, 2],
    });
  });

  // 6) Alt NOT metni
  const notText =
    'NOT: 1- Öğrenci, staj kabul formunu staj yapacağı iş yerindeki yetkiliye onaylatarak, Bölüm Web sayfasında belirtilen kurallara göre staj başlangıç tarihinden yirmi (20) gün önce teslim eder. Staj formlarını belirtilen süre içerisinde teslim etmeyen öğrenciler Staj yapamaz. 2- Staj yapacak öğrenci Staj Kabul Formunda belirttiği gün sayısından fazla staj yapamaz. 3- Bilgisayar ortamında 2 nüsha doldurulacaktır. Her staj türü için ayrı ayrı düzenlenecektir.';
  drawJustifiedParagraph(page, notText, {
    x: left,
    y: approvalY - 12,
    maxWidth: contentW,
    font: regular,
    size: 6.5,
    lineHeight: 8.6,
    color: DARK_GRAY,
  });

  drawDisclaimer(page, regular, 18);
  return Buffer.from(await pdf.save());
}

/** Günlük satırdan kısa konu başlığı çıkarır (yalnız o günün kelimelerinden, sabit şablon eklemez). */
function extractHeading(line: string, fallback: string): string {
  const clean = line.replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  const split = clean.split(/[:.;,]/)[0]?.trim() || clean;
  const words: string[] = [];
  for (const w of split.split(' ').slice(0, 6)) {
    if ([...words, w].join(' ').length > 44) break;
    words.push(w);
  }
  return words.join(' ') || fallback;
}

/** Defter gün sayfasına masaüstü ya da telefon ekran görüntüsü taklidi vektör çizim ekler. */
function drawScreenMockup(page: PDFPage, regular: PDFFont, x: number, y: number, w: number, h: number, variant: 'desktop' | 'mobile'): void {
  const frameBorder = rgb(0.42, 0.45, 0.5);
  const bg = rgb(0.97, 0.975, 0.985);
  const bar = rgb(0.86, 0.89, 0.92);
  const boxFill = rgb(0.9, 0.92, 0.95);
  const lineCol = rgb(0.68, 0.71, 0.75);

  if (variant === 'desktop') {
    page.drawRectangle({ x, y, width: w, height: h, color: bg, borderColor: frameBorder, borderWidth: 1 });
    // Üst pencere çubuğu
    const barH = 16;
    page.drawRectangle({ x, y: y + h - barH, width: w, height: barH, color: bar, borderColor: frameBorder, borderWidth: 0.6 });
    for (let i = 0; i < 3; i++) {
      page.drawCircle({ x: x + 10 + i * 9, y: y + h - barH / 2, size: 2.4, color: rgb(0.55, 0.58, 0.63) });
    }
    // Sol menü sütunu
    const sideW = w * 0.24;
    page.drawRectangle({ x: x + 6, y: y + 8, width: sideW, height: h - barH - 16, color: boxFill });
    for (let i = 0; i < 5; i++) {
      const ly = y + h - barH - 20 - i * 14;
      if (ly < y + 14) break;
      page.drawLine({ start: { x: x + 12, y: ly }, end: { x: x + sideW - 4, y: ly }, thickness: 2, color: lineCol });
    }
    // İçerik kartları
    const mainX = x + sideW + 14;
    const mainW = w - sideW - 22;
    page.drawRectangle({ x: mainX, y: y + h - barH - 36, width: mainW, height: 26, color: rgb(0.84, 0.93, 0.97) });
    page.drawLine({
      start: { x: mainX + 8, y: y + h - barH - 21 },
      end: { x: mainX + mainW * 0.55, y: y + h - barH - 21 },
      thickness: 3,
      color: BAU_NAVY,
    });
    const cardW = (mainW - 8) / 2;
    const cardH = Math.max(28, h - barH - 54);
    for (let c = 0; c < 2; c++) {
      const cx = mainX + c * (cardW + 8);
      page.drawRectangle({ x: cx, y: y + 10, width: cardW, height: cardH, color: boxFill, borderColor: lineCol, borderWidth: 0.5 });
      for (let r = 0; r < 3; r++) {
        const ry = y + cardH - 4 - r * 11;
        if (ry < y + 16) break;
        page.drawLine({ start: { x: cx + 7, y: ry }, end: { x: cx + cardW - 10 - r * 8, y: ry }, thickness: 1.8, color: lineCol });
      }
    }
  } else {
    // Telefon çerçevesi (ortalanmış)
    const phoneW = Math.min(108, w * 0.48);
    const px = x + (w - phoneW) / 2;
    page.drawRectangle({ x: px, y, width: phoneW, height: h, color: bg, borderColor: frameBorder, borderWidth: 1.4 });
    page.drawRectangle({ x: px + 6, y: y + 14, width: phoneW - 12, height: h - 28, color: rgb(1, 1, 1), borderColor: lineCol, borderWidth: 0.5 });
    page.drawLine({ start: { x: px + phoneW * 0.36, y: y + h - 7 }, end: { x: px + phoneW * 0.64, y: y + h - 7 }, thickness: 2, color: frameBorder });
    page.drawCircle({ x: px + phoneW / 2, y: y + 7, size: 3.2, borderColor: frameBorder, borderWidth: 0.7 });
    page.drawRectangle({ x: px + 11, y: y + h - 42, width: phoneW - 22, height: 22, color: rgb(0.84, 0.93, 0.97) });
    for (let r = 0; r < 4; r++) {
      const ry = y + h - 56 - r * 14;
      if (ry < y + 22) break;
      page.drawRectangle({ x: px + 11, y: ry - 6, width: phoneW - 22, height: 9, color: boxFill });
    }
  }

  // Altında küçük italik görünümlü açıklama
  const caption = 'Ekran görüntüsü';
  const cw = regular.widthOfTextAtSize(caption, 7.5);
  page.drawText(caption, {
    x: x + (w - cw) / 2,
    y: y - 12,
    font: regular,
    size: 7.5,
    color: MUTED_GRAY,
    xSkew: degrees(10),
  });
}

/**
 * Staj defteri PDF'i üretir: kapak + her iş günü için ayrı sayfa.
 * Tarih yalnızca her gün sayfasının ilk satırında yer alır (extractEntries uyumu için).
 */
export async function logbookPdf(d: LogbookData, opts: DocRenderOptions = {}): Promise<Buffer> {
  const { pdf, regular, bold } = await createDoc();
  const hw = !!opts.handwritten;
  const f = d.form;

  // --- KAPAK SAYFASI ---
  const cover = pdf.addPage([PAGE_W, PAGE_H]);
  // Üst ve alt geniş açık mavi şeritler
  cover.drawRectangle({ x: 0, y: PAGE_H - 68, width: PAGE_W, height: 68, color: BAU_LIGHT_BLUE });
  cover.drawRectangle({ x: 0, y: PAGE_H - 72, width: PAGE_W, height: 4, color: BAU_NAVY });
  cover.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 42, color: BAU_LIGHT_BLUE });
  cover.drawRectangle({ x: 0, y: 42, width: PAGE_W, height: 3, color: BAU_NAVY });

  drawCentered(cover, 'T.C.', PAGE_W / 2, 706, bold, 16, { color: BLACK });
  drawCentered(cover, 'BALIKESİR ÜNİVERSİTESİ', PAGE_W / 2, 680, bold, 18.5, { color: BLACK });
  drawCentered(cover, 'MÜHENDİSLİK FAKÜLTESİ', PAGE_W / 2, 654, bold, 16.5, { color: BLACK });
  cover.drawLine({ start: { x: 145, y: 636 }, end: { x: PAGE_W - 145, y: 636 }, thickness: 1.2, color: BAU_LIGHT_BLUE });

  drawCentered(cover, 'STAJ DEFTERİ', PAGE_W / 2, 586, bold, 25, { color: BAU_NAVY });

  // İki sütun etiket : değer satırları (kapakta GG.AA.YYYY biçiminde tarih bulunmaz)
  const labelX = 76;
  const colonX = 224;
  const valX = 236;
  const valMaxW = PAGE_W - valX - 60;
  let cy = 516;

  // BÖLÜM satırı kalın italik görünümlü
  cover.drawText('BÖLÜM', { x: labelX, y: cy, font: bold, size: 12, color: BLACK, xSkew: degrees(10) });
  cover.drawText(':', { x: colonX, y: cy, font: bold, size: 12, color: BLACK });
  cover.drawText('Bilgisayar Mühendisliği', { x: valX, y: cy, font: bold, size: 12, color: BLACK });
  cy -= 36;

  const coverRows1: [string, string][] = [
    ['Adı – Soyadı', f.fullName],
    ['T.C. Kimlik No', f.nationalId],
    ['Öğrenci No', f.studentNo],
  ];
  for (const [lbl, val] of coverRows1) {
    cover.drawText(lbl, { x: labelX, y: cy, font: bold, size: 11.5, color: BLACK });
    cover.drawText(':', { x: colonX, y: cy, font: bold, size: 11.5, color: BLACK });
    drawFieldValue(cover, val, {
      x: valX,
      y: cy,
      maxWidth: valMaxW,
      font: regular,
      size: 11.5,
      maxLines: 1,
      handwritten: hw,
      seedKey: `cov:${lbl}:${val}`,
    });
    cy -= 30;
  }

  cy -= 18; // Boşluk
  const internshipLabel = `Staj-${f.internshipNo} (${f.internshipType === 'yaz' ? 'Yaz Stajı' : 'Dönem İçi Staj'})`;
  const coverRows2: [string, string][] = [
    ['Staj Türü', internshipLabel],
    ['Staj Yeri', f.companyName],
  ];
  for (const [lbl, val] of coverRows2) {
    cover.drawText(lbl, { x: labelX, y: cy, font: bold, size: 11.5, color: BLACK });
    cover.drawText(':', { x: colonX, y: cy, font: bold, size: 11.5, color: BLACK });
    drawFieldValue(cover, val, {
      x: valX,
      y: cy,
      maxWidth: valMaxW,
      font: regular,
      size: 11.5,
      lineHeight: 15,
      maxLines: 2,
      handwritten: hw,
      seedKey: `cov2:${lbl}:${val}`,
    });
    cy -= 34;
  }

  // Alt bilgiler (teslim tarihi gün sayısı içermez, tarih ayrıştırıcıyı tetiklemez)
  let by = 226;
  const deliveryMonth = `Ekim ${f.endDate.slice(0, 4)}`;
  cover.drawText('DEFTER TESLİM TARİHİ :', { x: labelX, y: by, font: bold, size: 9.5, color: DARK_GRAY });
  drawFieldValue(cover, deliveryMonth, {
    x: labelX + 140,
    y: by,
    maxWidth: 160,
    font: regular,
    size: 9.5,
    maxLines: 1,
    handwritten: hw,
    seedKey: `cov-del:${deliveryMonth}`,
  });

  by -= 36;
  cover.drawText('ÖĞRENCİ İMZASI :', { x: labelX, y: by, font: bold, size: 9.5, color: DARK_GRAY });
  drawSignature(cover, f.fullName, labelX + 130, by + 16, 0.85);

  by -= 38;
  cover.drawText('AKADEMİK DANIŞMAN :', { x: labelX, y: by, font: bold, size: 9.5, color: DARK_GRAY });
  drawFieldValue(cover, d.advisor, {
    x: labelX + 140,
    y: by,
    maxWidth: 200,
    font: regular,
    size: 9.5,
    maxLines: 1,
    handwritten: hw,
    seedKey: `cov-adv:${d.advisor}`,
  });

  // Sağ altta yuvarlak BAÜ amblemi
  drawEmblem(cover, bold, regular, PAGE_W - 96, 152, 42);
  drawDisclaimer(cover, regular, 52);

  // --- GÜN SAYFALARI ---
  const marginX = 42;
  const contentW = PAGE_W - marginX * 2; // 511 pt
  const stampInfo = {
    companyName: f.companyName,
    address: d.company?.address ?? 'Altıeylül / Balıkesir',
    taxOffice: d.company?.taxOffice ?? 'Karesi V.D.',
    vkn: d.company?.vkn ?? '1000000001',
    phone: d.company?.phone,
  };

  d.entries.forEach((entry, idx) => {
    const page = pdf.addPage([PAGE_W, PAGE_H]);

    // En üst satır: yalnız burada tarih geçer
    const dateLine = `Tarih: ${trDate(entry.date)} ${gunAdi(entry.date)}`;
    page.drawText(dateLine, { x: marginX, y: 800, font: bold, size: 10.5, color: BLACK });
    page.drawLine({ start: { x: marginX, y: 791 }, end: { x: marginX + contentW, y: 791 }, thickness: 0.9, color: BAU_NAVY });

    // Bölümleri oluştur (1–2 konu başlığı + paragraflar)
    const rawLines = entry.lines.map((l) => l.trim()).filter(Boolean);
    const sections: { heading: string; paragraphs: string[] }[] = [];
    if (rawLines.length <= 1) {
      const only = rawLines[0] ?? 'Günlük uygulama çalışması yapıldı.';
      sections.push({ heading: extractHeading(only, 'Günlük Çalışma'), paragraphs: [only] });
    } else {
      const mid = Math.ceil(rawLines.length / 2);
      const firstPart = rawLines.slice(0, mid);
      const secondPart = rawLines.slice(mid);
      sections.push({ heading: extractHeading(firstPart[0]!, 'Günlük Çalışma'), paragraphs: firstPart });
      if (secondPart.length) {
        sections.push({ heading: extractHeading(secondPart[0]!, 'Uygulama Detayı'), paragraphs: secondPart });
      }
    }

    const bodyTop = 770;
    const bodyBottom = 148;
    const availH = bodyTop - bodyBottom;

    // Yazı boyutunu hesapla: önce 10 pt, sığmazsa 9 pt
    const measureBody = (size: number) => {
      const lh = size === 10 ? 14.5 : 13;
      const headSize = size + 0.5;
      let total = 0;
      for (const sec of sections) {
        total += headSize + 6;
        for (const para of sec.paragraphs) {
          total += wrapText(para, regular, size, contentW).length * lh + 7;
        }
        total += 6;
      }
      return total;
    };

    const bodySize = measureBody(10) <= availH ? 10 : 9;
    const lineHeight = bodySize === 10 ? 14.5 : 13;
    let y = bodyTop;

    for (let sIdx = 0; sIdx < sections.length; sIdx++) {
      const sec = sections[sIdx]!;
      if (y - lineHeight < bodyBottom) break;
      page.drawText(sec.heading, {
        x: marginX,
        y,
        font: bold,
        size: bodySize + 0.5,
        color: hw ? INK_BLUE : BAU_NAVY,
        ...(hw ? { xSkew: degrees(10) } : {}),
      });
      y -= bodySize + 7;

      let stopped = false;
      for (let pIdx = 0; pIdx < sec.paragraphs.length; pIdx++) {
        const res = drawJustifiedParagraph(page, sec.paragraphs[pIdx]!, {
          x: marginX,
          y,
          maxWidth: contentW,
          font: regular,
          size: bodySize,
          lineHeight,
          handwritten: hw,
          seedKey: `lb:${entry.date}:${sIdx}:${pIdx}`,
          minY: bodyBottom,
        });
        y = res.nextY - 7;
        if (res.truncated || y < bodyBottom) {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
      y -= 6;
    }

    // Her üçüncü günde yer varsa ekran görüntüsü taklidi çizim
    if (idx % 3 === 2) {
      const mockH = 128;
      const mockW = 248;
      const mockY = y - mockH - 12;
      if (mockY >= bodyBottom + 18) {
        drawScreenMockup(page, regular, PAGE_W / 2 - mockW / 2, mockY, mockW, mockH, idx % 6 === 2 ? 'desktop' : 'mobile');
      }
    }

    // Alt kenarlıklı imza / kaşe / sayfa no kutusu (tarih içermez)
    const boxY = 58;
    const boxH = 74;
    const col1W = 216;
    const col2W = 215;
    const col3W = contentW - col1W - col2W; // 80 pt

    drawBox(page, marginX, boxY, col1W, boxH);
    drawBox(page, marginX + col1W, boxY, col2W, boxH);
    drawBox(page, marginX + col1W + col2W, boxY, col3W, boxH);

    // Sol hücre: Konu + Staj sorumlusu
    const dayTopic = sections[0]?.heading ?? 'Günlük Çalışma';
    page.drawText('Konu:', { x: marginX + 6, y: boxY + boxH - 14, font: bold, size: 8.2, color: BLACK });
    const topicLines = wrapText(dayTopic, regular, 8, col1W - 12).slice(0, 2);
    topicLines.forEach((tl, ti) => {
      page.drawText(tl, { x: marginX + 6, y: boxY + boxH - 26 - ti * 10, font: regular, size: 8, color: hw ? INK_BLUE : BLACK });
    });
    const supLine = truncateWithEllipsis(`Yetkili: ${d.supervisor}`, regular, 7.2, col1W - 12);
    page.drawText(supLine, { x: marginX + 6, y: boxY + 9, font: regular, size: 7.2, color: DARK_GRAY });

    // Orta hücre: Kaşe + İmza
    const midX = marginX + col1W;
    drawStamp(page, bold, regular, stampInfo, midX + col2W * 0.54, boxY + boxH / 2, {
      width: 128,
      height: 44,
      seedKey: `lb-stamp:${idx}`,
    });
    drawSignature(page, d.supervisor, midX + 16, boxY + 52, 0.78);

    // Sağ hücre: Kare kutuda sayfa numarası + (Sayfa No)
    const rightX = marginX + col1W + col2W;
    const sqW = 34;
    const sqH = 28;
    const sqX = rightX + (col3W - sqW) / 2;
    const sqY = boxY + 28;
    drawBox(page, sqX, sqY, sqW, sqH);
    drawCentered(page, String(idx + 1), rightX + col3W / 2, sqY + 9, bold, 11, { color: BLACK });
    drawCentered(page, '(Sayfa No)', rightX + col3W / 2, boxY + 11, regular, 7.2, { color: DARK_GRAY });

    // Kutu altında tek satır / dar küçük teslim notu (tarih yok)
    const note =
      'Staj Defteri, dönemin başlamasından itibaren 1 ay içinde Bilgisayar Mühendisliği Bölüm Sekreterliğine teslim edilecektir. Mezun olan öğrenciler ise staj tarihlerinin son gününden itibaren 1 ay içinde teslim etmelidir.';
    const noteLines = wrapText(note, regular, 6.4, contentW);
    noteLines.forEach((nl, ni) => {
      page.drawText(nl, { x: marginX, y: 45 - ni * 8.2, font: regular, size: 6.4, color: DARK_GRAY });
    });

    drawDisclaimer(page, regular, 16);
  });

  return Buffer.from(await pdf.save());
}

/**
 * Staj Sicil Fişi PDF'i üretir.
 * Mock LLM sağlayıcısının metin ayrıştırıcısıyla uyumlu özet satırları içerir;
 * stamped=false iken kaşe çizilmez ve metinde kaşe/mühür kelimesi geçmez.
 */
export async function evaluationPdf(d: EvaluationData, opts: DocRenderOptions = {}): Promise<Buffer> {
  const { pdf, regular, bold } = await createDoc();
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  const hw = !!opts.handwritten;
  const f = d.form;

  const left = 42;
  const contentW = PAGE_W - left * 2; // 511 pt

  // Sağ üstte -GİZLİ-
  const gizli = '-GİZLİ-';
  page.drawText(gizli, {
    x: left + contentW - bold.widthOfTextAtSize(gizli, 9.5),
    y: 814,
    font: bold,
    size: 9.5,
    color: BLACK,
  });

  // Başlık
  drawCentered(page, 'T.C. BALIKESİR ÜNİVERSİTESİ', PAGE_W / 2, 792, bold, 12);
  drawCentered(page, 'MÜHENDİSLİK FAKÜLTESİ', PAGE_W / 2, 775, bold, 11.5);
  drawCentered(page, 'BİLGİSAYAR MÜHENDİSLİĞİ BÖLÜMÜ', PAGE_W / 2, 758, bold, 11.5);
  drawCentered(page, 'STAJ SİCİL FİŞİ', PAGE_W / 2, 736, bold, 13, { underline: true });

  // 1) ÖĞRENCİNİN 2 sütunlu tablo
  let y = 710;
  drawCentered(page, 'ÖĞRENCİNİN', PAGE_W / 2, y, bold, 9.5, { underline: true });
  y -= 8;

  const infoLabelW = 132;
  const infoValW = contentW - infoLabelW;
  const infoRowH = 21;
  const infoRows: [string, string][] = [
    ['Adı-Soyadı:', f.fullName],
    ['Öğrenci No:', f.studentNo],
    ['İşletme Adı:', f.companyName],
    ['Staj Konusu:', d.topic],
    ['Çalıştığı Kısımlar:', d.sections],
    ['Staj Tarihleri:', `${trDate(f.startDate)} – ${trDate(f.endDate)}`],
  ];
  infoRows.forEach(([label, val], i) => {
    const ry = y - (i + 1) * infoRowH;
    drawBox(page, left, ry, infoLabelW, infoRowH);
    drawBox(page, left + infoLabelW, ry, infoValW, infoRowH);
    page.drawText(label, { x: left + 6, y: ry + 7, font: bold, size: 8.6, color: BLACK });
    drawFieldValue(page, val, {
      x: left + infoLabelW + 7,
      y: ry + 7,
      maxWidth: infoValW - 14,
      font: regular,
      size: 8.8,
      maxLines: 1,
      handwritten: hw,
      seedKey: `ev-info:${i}:${val}`,
    });
  });

  y -= infoRows.length * infoRowH + 18;

  // 2) AMİRİN DEĞERLENDİRMESİ tablosu
  drawCentered(page, 'AMİRİN DEĞERLENDİRMESİ', PAGE_W / 2, y, bold, 9.5, { underline: true });
  y -= 8;

  const evalLabelW = 356;
  const evalValW = contentW - evalLabelW;
  const evalRowH = 20;
  const criteria: [string, string][] = [
    ['Devam Durumu', d.grades[0]],
    ['Sorumluluk Duygusu', d.grades[1]],
    ['İşi Vaktinde ve Tam Yapma', d.grades[2]],
    ['Grup Çalışmasına Yatkınlık', d.grades[3]],
    ['Kendisini Geliştirme İsteği', d.grades[4]],
  ];
  criteria.forEach(([label, grade], i) => {
    const ry = y - (i + 1) * evalRowH;
    drawBox(page, left, ry, evalLabelW, evalRowH);
    drawBox(page, left + evalLabelW, ry, evalValW, evalRowH);
    page.drawText(label, { x: left + 6, y: ry + 6.5, font: regular, size: 8.8, color: BLACK });
    drawFieldValue(page, `: ${grade}`, {
      x: left + evalLabelW + 14,
      y: ry + 6.5,
      maxWidth: evalValW - 20,
      font: hw ? regular : bold,
      size: 9.2,
      maxLines: 1,
      handwritten: hw,
      seedKey: `ev-grade:${i}:${grade}`,
    });
  });

  y -= criteria.length * evalRowH + 16;
  drawCentered(page, 'A( Pekiyi - 4)   B(İyi - 3)   C(Orta - 2)   D(Başarısız - 1)', PAGE_W / 2, y, bold, 8.6);
  y -= 14;
  drawCentered(
    page,
    'Lütfen, alfabetik skalayı kullanarak stajyerin yukarda listelenen beceri ve davranışlarına not veriniz.',
    PAGE_W / 2,
    y,
    regular,
    8,
    { color: DARK_GRAY },
  );

  // Mock LLM sağlayıcısı ve hızlı okuma için tek satırlık özet bloğu
  y -= 14;
  const sumH = 66;
  const sumY = y - sumH;
  drawBox(page, left, sumY, contentW, sumH, rgb(0.985, 0.988, 0.995));
  const summaryLines = [
    `Öğrenci No: ${f.studentNo}`,
    `Staj yapılan işyeri: ${f.companyName}`,
    `Devam ettiği gün: ${d.attendedDays}   Devamsızlık: ${d.absentDays}`,
    `Genel değerlendirme: ${d.result === 'olumlu' ? 'BAŞARILI' : 'BAŞARISIZ'}`,
  ];
  summaryLines.forEach((line, i) => {
    const ly = y - 14 - i * 14.5;
    if (hw) {
      const colon = line.indexOf(':');
      const head = line.slice(0, colon + 1);
      const val = line.slice(colon + 1).trim();
      page.drawText(head, { x: left + 8, y: ly, font: bold, size: 8.4, color: BLACK });
      const hwX = left + 8 + bold.widthOfTextAtSize(`${head} `, 8.4);
      drawFieldValue(page, val, {
        x: hwX,
        y: ly,
        maxWidth: contentW - (hwX - left) - 10,
        font: regular,
        size: 8.6,
        maxLines: 1,
        handwritten: true,
        seedKey: `ev-sum:${i}:${val}`,
      });
    } else {
      page.drawText(line, { x: left + 8, y: ly, font: i === 3 ? bold : regular, size: 8.5, color: BLACK });
    }
  });

  // 3) 3x3 İmza tablosu
  y = sumY - 14;
  const sigCol1 = 112;
  const sigCol2 = 199;
  const sigCol3 = contentW - sigCol1 - sigCol2; // 200 pt
  const sigHeadH = 22;
  const sigRowH = 40;
  const sigTotalH = sigHeadH + sigRowH * 2;
  const sigBottomY = y - sigTotalH;

  // Üst başlık satırı
  drawBox(page, left, y - sigHeadH, sigCol1 + sigCol2, sigHeadH);
  drawBox(page, left + sigCol1 + sigCol2, y - sigHeadH, sigCol3, sigHeadH);
  drawCentered(page, 'AMİRİN', left + (sigCol1 + sigCol2) / 2, y - 14.5, bold, 8.8);
  // Not: MockProvider `/imza/i` ve `/ka[sş]e|m[uü]h[uü]r/i` aradığı için küçük 'imza' kullanılır
  // ve stamped=false iken metinde kaşe/mühür geçmez.
  const sigHeaderRight = d.stamped ? '(Kaşe ve imza)' : '(Yetkili imzası)';
  drawCentered(page, sigHeaderRight, left + sigCol1 + sigCol2 + sigCol3 / 2, y - 14.5, bold, 8.4);

  // Adı - Soyadı satırı
  const row1Y = y - sigHeadH - sigRowH;
  drawBox(page, left, row1Y, sigCol1, sigRowH);
  drawBox(page, left + sigCol1, row1Y, sigCol2, sigRowH);
  page.drawText('Adı - Soyadı', { x: left + 6, y: row1Y + 16, font: bold, size: 8.4, color: BLACK });
  drawFieldValue(page, d.supervisor, {
    x: left + sigCol1 + 6,
    y: row1Y + 16,
    maxWidth: sigCol2 - 12,
    font: regular,
    size: 8.5,
    maxLines: 2,
    handwritten: hw,
    seedKey: `ev-sup:${d.supervisor}`,
  });

  // Ünvanı satırı
  const row2Y = row1Y - sigRowH;
  drawBox(page, left, row2Y, sigCol1, sigRowH);
  drawBox(page, left + sigCol1, row2Y, sigCol2, sigRowH);
  page.drawText('Ünvanı', { x: left + 6, y: row2Y + 16, font: bold, size: 8.4, color: BLACK });
  drawFieldValue(page, d.supervisorTitle, {
    x: left + sigCol1 + 6,
    y: row2Y + 16,
    maxWidth: sigCol2 - 12,
    font: regular,
    size: 8.5,
    maxLines: 2,
    handwritten: hw,
    seedKey: `ev-title:${d.supervisorTitle}`,
  });

  // Sağ sütun: imza her zaman çizilir, kaşe yalnızca stamped=true iken çizilir
  const sigBoxX = left + sigCol1 + sigCol2;
  drawBox(page, sigBoxX, sigBottomY, sigCol3, sigRowH * 2);
  if (d.stamped) {
    drawStamp(
      page,
      bold,
      regular,
      {
        companyName: f.companyName,
        address: d.company?.address ?? 'Altıeylül / Balıkesir',
        taxOffice: d.company?.taxOffice ?? 'Karesi V.D.',
        vkn: d.company?.vkn ?? '1000000001',
        phone: d.company?.phone,
      },
      sigBoxX + sigCol3 * 0.56,
      sigBottomY + sigRowH,
      { width: 136, height: 48, seedKey: `ev-stamp:${f.studentNo}` },
    );
  }
  drawSignature(page, d.supervisor, sigBoxX + 18, sigBottomY + sigRowH + 14, 0.85);

  // 4) Altta çerçeveli Staj Komisyonu alanı (boş bırakılır)
  const commTop = sigBottomY - 16;
  const commH = 122;
  const commY = commTop - commH;
  drawBox(page, left, commY, contentW, commH);
  drawCentered(
    page,
    'Bu Kısım Balıkesir Üniversitesi Staj Komisyonu Tarafından Doldurulacaktır.',
    PAGE_W / 2,
    commTop - 15,
    bold,
    8.2,
  );
  page.drawLine({ start: { x: left, y: commTop - 22 }, end: { x: left + contentW, y: commTop - 22 }, thickness: 0.7, color: BORDER_COLOR });
  drawCentered(page, 'STAJ KOMİSYONU', PAGE_W / 2, commTop - 38, bold, 9.5);

  page.drawText('....... İŞ GÜNÜ KABUL', { x: left + 16, y: commTop - 64, font: bold, size: 8.6, color: BLACK });
  page.drawText('Üye', { x: left + 220, y: commTop - 64, font: bold, size: 8.6, color: BLACK });
  page.drawText('Üye', { x: left + 318, y: commTop - 64, font: bold, size: 8.6, color: BLACK });
  page.drawText('Üye', { x: left + 416, y: commTop - 64, font: bold, size: 8.6, color: BLACK });

  page.drawText('....... İŞ GÜNÜ RED', { x: left + 16, y: commTop - 86, font: bold, size: 8.6, color: BLACK });
  page.drawText('Tarih: ..........', { x: left + 16, y: commTop - 108, font: regular, size: 8.6, color: BLACK });

  drawDisclaimer(page, regular, 18);
  return Buffer.from(await pdf.save());
}

/**
 * Dijital PDF'i sayfa sayfa gri tonlamalı JPEG'e çevirip hafif eğimli tarama görünümünde
 * metin katmanı olmayan yeni bir PDF'e yerleştirir. pdftoppm yoksa ya da hata verirse null döner.
 */
export async function scanPdf(pdf: Buffer): Promise<Buffer | null> {
  const dir = await mkdtemp(path.join(tmpdir(), 'staj-scan-'));
  try {
    const inPath = path.join(dir, 'in.pdf');
    await writeFile(inPath, pdf);
    try {
      await run('pdftoppm', ['-r', '110', '-jpeg', '-jpegopt', 'quality=72', '-gray', inPath, path.join(dir, 'p')], {
        timeout: 120_000,
      });
    } catch {
      return null;
    }

    const jpgs = (await readdir(dir))
      .filter((name) => name.endsWith('.jpg'))
      .sort((a, b) => Number(/(\d+)\.jpg$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.jpg$/.exec(b)?.[1] ?? 0));
    if (!jpgs.length) return null;

    const out = await PDFDocument.create();
    for (let i = 0; i < jpgs.length; i++) {
      const jpgBytes = await readFile(path.join(dir, jpgs[i]!));
      const img = await out.embedJpg(jpgBytes);
      const page = out.addPage([PAGE_W, PAGE_H]);

      // Açık gri tarama zemini
      page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: SCAN_BG });

      // En az %92 genişlik kaplayan neredeyse tam sayfa görüntü (inspectPdf >= %60 kapsama için)
      const scale = Math.min((PAGE_W * 0.94) / img.width, (PAGE_H * 0.95) / img.height);
      const w = img.width * scale;
      const h = img.height * scale;

      // Sayfaya göre deterministik 0.3–0.9 derece arası eğim
      const rng = makeRng(0x5ca11 + i * 7919);
      const angleDeg = (i % 2 === 0 ? 1 : -1) * (0.3 + rng() * 0.6);
      const rad = (angleDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = PAGE_W / 2 + 5;
      const cy = PAGE_H / 2;
      const x = cx - (w / 2) * cos + (h / 2) * sin;
      const y = cy - (w / 2) * sin - (h / 2) * cos;

      page.drawImage(img, { x, y, width: w, height: h, rotate: degrees(angleDeg) });

      // Sol kenarda spiral cilt taklidi (vektör delik + halka; metin ve ek resim yok)
      for (let ry = 48; ry <= PAGE_H - 42; ry += 35) {
        page.drawEllipse({
          x: 16,
          y: ry,
          xScale: 3.1,
          yScale: 3.9,
          color: rgb(0.28, 0.28, 0.3),
        });
        page.drawEllipse({
          x: 7,
          y: ry + 1,
          xScale: 8.5,
          yScale: 2.6,
          borderColor: rgb(0.2, 0.2, 0.22),
          borderWidth: 1.4,
        });
      }
    }

    return Buffer.from(await out.save());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
