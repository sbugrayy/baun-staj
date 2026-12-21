import { type PDFPage, rgb } from 'pdf-lib';
import {
  createDoc,
  drawBox,
  drawCentered,
  drawDisclaimer,
  drawJustifiedParagraph,
  scanPdf,
  wrapText,
} from '../lib/sample-docs.js';
import type { SampleKind, TemplateStructure } from '../llm/types.js';
import { SAMPLE_KIND_LABELS } from './extract.js';

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 44;
const TOP_Y = PAGE_H - 48;
const BOTTOM_MIN_Y = 48;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const BLACK = rgb(0, 0, 0);
const MUTED = rgb(0.38, 0.4, 0.44);
const HEADER_FILL = rgb(0.95, 0.96, 0.98);

/**
 * Çıkarılan belge yapısından A4 boyutunda sahte örnek PDF üretir:
 * ortalı kalın başlıklar, iki sütunlu kenarlıklı alan tablosu, iki yana yaslı paragraflar
 * ve her sayfanın altında örnek veri uyarısı.
 */
export async function renderTemplatePdf(structure: TemplateStructure, kind: SampleKind): Promise<Buffer> {
  const { pdf, regular, bold } = await createDoc();

  let page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  drawDisclaimer(page, regular, 18);
  let y = TOP_Y;

  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    drawDisclaimer(page, regular, 18);
    y = TOP_Y;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_MIN_Y) newPage();
  };

  // Üst tür etiketi
  drawCentered(page, SAMPLE_KIND_LABELS[kind].toLocaleUpperCase('tr-TR'), PAGE_W / 2, y, bold, 8.2, { color: MUTED });
  y -= 18;

  // Ana başlık (ortalı kalın)
  const titleLines = wrapText(structure.title || SAMPLE_KIND_LABELS[kind], bold, 12.5, CONTENT_W);
  for (const line of titleLines) {
    ensureSpace(16);
    drawCentered(page, line, PAGE_W / 2, y, bold, 12.5, { color: BLACK });
    y -= 16;
  }

  // Alt başlıklar (ana başlığın tekrarı atlanır)
  const normTitle = (structure.title || '').trim().toLocaleLowerCase('tr-TR');
  const subHeadings = structure.headings.filter((h) => h.trim().toLocaleLowerCase('tr-TR') !== normTitle);
  if (subHeadings.length) {
    y -= 4;
    for (const h of subHeadings) {
      const hLines = wrapText(h, bold, 9.8, CONTENT_W);
      ensureSpace(hLines.length * 13 + 4);
      for (const line of hLines) {
        drawCentered(page, line, PAGE_W / 2, y, bold, 9.8, { color: BLACK });
        y -= 13;
      }
      y -= 2;
    }
  }

  // Alanlar: iki sütunlu kenarlıklı tablo (Etiket | Sahte değer)
  if (structure.fields.length) {
    y -= 10;
    const labelColW = Math.round(CONTENT_W * 0.4);
    const valColW = CONTENT_W - labelColW;
    const headerH = 22;

    const drawTableHeader = () => {
      ensureSpace(headerH + 22);
      drawBox(page, MARGIN_X, y - headerH, labelColW, headerH, HEADER_FILL);
      drawBox(page, MARGIN_X + labelColW, y - headerH, valColW, headerH, HEADER_FILL);
      page.drawText('Alan Etiketi', { x: MARGIN_X + 6, y: y - 14.5, font: bold, size: 8.5, color: BLACK });
      page.drawText('Örnek Değer', { x: MARGIN_X + labelColW + 6, y: y - 14.5, font: bold, size: 8.5, color: BLACK });
      y -= headerH;
    };

    drawTableHeader();

    const fontSize = 8.4;
    const lineH = 11.5;
    for (const field of structure.fields) {
      const labelLines = wrapText(field.label, bold, fontSize, labelColW - 12);
      const valLines = wrapText(field.sample || '—', regular, fontSize, valColW - 12);
      const lineCount = Math.max(labelLines.length, valLines.length, 1);
      const rowH = Math.max(20, lineCount * lineH + 9);

      if (y - rowH < BOTTOM_MIN_Y) {
        newPage();
        drawTableHeader();
      }

      drawBox(page, MARGIN_X, y - rowH, labelColW, rowH);
      drawBox(page, MARGIN_X + labelColW, y - rowH, valColW, rowH);

      labelLines.forEach((line, idx) => {
        page.drawText(line, { x: MARGIN_X + 6, y: y - 13 - idx * lineH, font: bold, size: fontSize, color: BLACK });
      });
      valLines.forEach((line, idx) => {
        page.drawText(line, { x: MARGIN_X + labelColW + 6, y: y - 13 - idx * lineH, font: regular, size: fontSize, color: BLACK });
      });

      y -= rowH;
    }
  }

  // Paragraflar (iki yana yaslı, gerekirse sonraki sayfaya taşar)
  if (structure.paragraphs.length) {
    y -= 14;
    const fontSize = 9.2;
    const lineH = 13;
    for (const p of structure.paragraphs) {
      const lines = wrapText(p, regular, fontSize, CONTENT_W);
      if (!lines.length) continue;
      const needed = lines.length * lineH + 6;
      if (y - needed < BOTTOM_MIN_Y) newPage();
      const res = drawJustifiedParagraph(page, p, {
        x: MARGIN_X,
        y,
        maxWidth: CONTENT_W,
        font: regular,
        size: fontSize,
        lineHeight: lineH,
        minY: BOTTOM_MIN_Y,
      });
      y = res.nextY - 6;
    }
  }

  return Buffer.from(await pdf.save());
}

/** Dijital örnek PDF'i ve (pdftoppm varsa) taranmış sürümünü birlikte üretir. */
export async function renderTemplatePdfs(
  structure: TemplateStructure,
  kind: SampleKind,
): Promise<{ digital: Buffer; scanned: Buffer | null }> {
  const digital = await renderTemplatePdf(structure, kind);
  const scanned = await scanPdf(digital);
  return { digital, scanned };
}
