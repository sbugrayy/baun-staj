import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { pdfToImages } from '../lib/documents.js';
import { HttpError } from '../lib/http.js';
import { fakeSampleForLabel } from '../llm/mock.js';
import type { LlmProvider, SampleKind, TemplateStructure } from '../llm/types.js';

const run = promisify(execFile);

export const SAMPLE_KINDS = ['ek1', 'ek1a', 'ek3', 'defter', 'sicil', 'diger'] as const;

export const SAMPLE_KIND_LABELS: Record<SampleKind, string> = {
  ek1: 'EK-1 (yaz)',
  ek1a: 'EK-1A (dönem içi)',
  ek3: 'EK-3 listesi',
  defter: 'Staj defteri',
  sicil: 'Sicil fişi',
  diger: 'Diğer',
};

export const TEMPLATE_MIME = {
  PDF: 'application/pdf',
  DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

export type TemplateSourceMime = (typeof TEMPLATE_MIME)[keyof typeof TEMPLATE_MIME];

const UNSUPPORTED_FILE_MSG = 'Desteklenmeyen dosya türü. Yalnızca PDF, DOCX veya XLSX yüklenebilir.';

function isZipHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** Dosyanın gerçek bayt içeriğine göre türünü doğrular (yalnız PDF, DOCX, XLSX). */
export async function detectTemplateMime(buffer: Buffer): Promise<TemplateSourceMime> {
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return TEMPLATE_MIME.PDF;
  if (isZipHeader(buffer)) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      if (zip.file('word/document.xml')) return TEMPLATE_MIME.DOCX;
      if (zip.file('xl/workbook.xml')) return TEMPLATE_MIME.XLSX;
    } catch {
      throw new HttpError(415, UNSUPPORTED_FILE_MSG);
    }
  }
  throw new HttpError(415, UNSUPPORTED_FILE_MSG);
}

function normalizeMimeOrExt(mimeOrExt: string): TemplateSourceMime | null {
  const s = mimeOrExt.trim().toLowerCase();
  if (s === TEMPLATE_MIME.PDF || s === 'pdf' || s.endsWith('.pdf')) return TEMPLATE_MIME.PDF;
  if (s === TEMPLATE_MIME.DOCX || s === 'docx' || s.endsWith('.docx')) return TEMPLATE_MIME.DOCX;
  if (s === TEMPLATE_MIME.XLSX || s === 'xlsx' || s.endsWith('.xlsx')) return TEMPLATE_MIME.XLSX;
  return null;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function findBalancedEnd(xml: string, tagName: string, openTagEnd: number): number {
  const re = new RegExp(`<(\\/)?${tagName}(?=[\\s/>])([^>]*)>`, 'g');
  re.lastIndex = openTagEnd;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2] ?? '';
    const isSelfClosing = !isClose && attrs.trimEnd().endsWith('/');
    if (isSelfClosing) continue;
    if (isClose) {
      depth--;
      if (depth === 0) return m.index;
    } else {
      depth++;
    }
  }
  return -1;
}

function extractParagraphLines(pInner: string): string[] {
  let raw = '';
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:br(?:\s[^>]*)?\/>|<w:cr(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(pInner)) !== null) {
    if (m[1] !== undefined) raw += decodeXmlEntities(m[1]);
    else if (m[0].startsWith('<w:tab')) raw += ' ';
    else raw += '\n';
  }
  return raw
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function extractTopLevelElements(xml: string, tagName: string): string[] {
  const items: string[] = [];
  const openRe = new RegExp(`<${tagName}(?=[\\s/>])([^>]*)>`, 'g');
  let pos = 0;
  while (pos < xml.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(xml);
    if (!m) break;
    const attrs = m[1] ?? '';
    const afterOpen = m.index + m[0].length;
    if (attrs.trimEnd().endsWith('/')) {
      pos = afterOpen;
      continue;
    }
    const closeIdx = findBalancedEnd(xml, tagName, afterOpen);
    if (closeIdx < 0) {
      pos = afterOpen;
      continue;
    }
    items.push(xml.slice(afterOpen, closeIdx));
    pos = closeIdx + `</${tagName}>`.length;
  }
  return items;
}

function extractTableLines(tblInner: string): string[] {
  const lines: string[] = [];
  for (const rowXml of extractTopLevelElements(tblInner, 'w:tr')) {
    const cells: string[] = [];
    for (const cellXml of extractTopLevelElements(rowXml, 'w:tc')) {
      const cellText = extractContainerLines(cellXml).join(' ').replace(/\s+/g, ' ').trim();
      if (cellText) cells.push(cellText);
    }
    if (cells.length) lines.push(cells.join(' | '));
  }
  return lines;
}

function extractContainerLines(containerXml: string): string[] {
  const lines: string[] = [];
  const openRe = /<(w:tbl|w:p)(?=[\s/>])([^>]*)>/g;
  let pos = 0;
  while (pos < containerXml.length) {
    openRe.lastIndex = pos;
    const m = openRe.exec(containerXml);
    if (!m) break;
    const tag = m[1]!;
    const attrs = m[2] ?? '';
    const afterOpen = m.index + m[0].length;
    if (attrs.trimEnd().endsWith('/')) {
      pos = afterOpen;
      continue;
    }
    const closeIdx = findBalancedEnd(containerXml, tag, afterOpen);
    if (closeIdx < 0) {
      pos = afterOpen;
      continue;
    }
    const inner = containerXml.slice(afterOpen, closeIdx);
    pos = closeIdx + `</${tag}>`.length;

    if (tag === 'w:p') lines.push(...extractParagraphLines(inner));
    else lines.push(...extractTableLines(inner));
  }
  return lines;
}

/** word/document.xml içinden paragrafları, tablo satırlarını ve metin kutularını (w:txbxContent) satır satır çıkarır. */
function parseDocxXml(xml: string): string {
  const textBoxes: string[] = [];
  let stripped = '';
  let pos = 0;
  const txbxRe = /<w:txbxContent(?=[\s/>])([^>]*)>/g;
  while (pos < xml.length) {
    txbxRe.lastIndex = pos;
    const m = txbxRe.exec(xml);
    if (!m) {
      stripped += xml.slice(pos);
      break;
    }
    stripped += xml.slice(pos, m.index);
    const attrs = m[1] ?? '';
    const afterOpen = m.index + m[0].length;
    if (attrs.trimEnd().endsWith('/')) {
      pos = afterOpen;
      continue;
    }
    const closeIdx = findBalancedEnd(xml, 'w:txbxContent', afterOpen);
    if (closeIdx < 0) {
      pos = afterOpen;
      continue;
    }
    textBoxes.push(xml.slice(afterOpen, closeIdx));
    pos = closeIdx + '</w:txbxContent>'.length;
  }

  const bodies = extractTopLevelElements(stripped, 'w:body');
  const mainXml = bodies.length ? bodies.join('\n') : stripped;
  const lines = extractContainerLines(mainXml);
  for (const tb of textBoxes) {
    lines.push(...extractContainerLines(tb));
  }
  return lines.join('\n');
}

async function extractPdfText(buffer: Buffer, llm?: LlmProvider): Promise<string> {
  // Ham dosya yalnız geçici klasöre sabit adla yazılır ve her durumda finally içinde silinir.
  const dir = await mkdtemp(path.join(tmpdir(), 'sablon-'));
  try {
    const file = path.join(dir, 'input.pdf');
    await writeFile(file, buffer);
    let text = '';
    try {
      const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], {
        maxBuffer: 20 * 1024 * 1024,
        timeout: 60_000,
      });
      text = stdout;
    } catch {
      text = '';
    }

    // Taranmış PDF: metin katmanı boşsa ilk 3 sayfanın görüntüsünden LLM ile metin çıkarmayı dene.
    if (text.trim().length < 30 && llm) {
      try {
        const images = await pdfToImages(file, 3, { dpi: 120, jpeg: true });
        if (images.length) {
          const ocr = await llm.transcribePages(images, 1);
          if (ocr.trim().length > text.trim().length) text = ocr;
        }
      } catch {
        // pdftoppm kurulu değilse ya da OCR başarısız olursa mevcut metinle devam edilir.
      }
    }
    return text;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new HttpError(415, 'Geçersiz DOCX dosyası.');
  }
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new HttpError(415, 'Geçersiz DOCX dosyası.');
  const xml = await docFile.async('string');
  return parseDocxXml(xml);
}

function xlsxCellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) {
    const dd = String(v.getUTCDate()).padStart(2, '0');
    const mm = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}.${mm}.${v.getUTCFullYear()}`;
  }
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
  if (typeof v === 'object') {
    if ('result' in v) return xlsxCellText((v as { result: ExcelJS.CellValue }).result);
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join('').trim();
    if ('text' in v) return String((v as { text: unknown }).text).trim();
  }
  return String(v).trim();
}

async function extractXlsxText(buffer: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(new Uint8Array(buffer).buffer);
  } catch {
    throw new HttpError(415, 'Geçersiz XLSX dosyası.');
  }
  const lines: string[] = [];
  for (const ws of wb.worksheets) {
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const s = xlsxCellText(cell.value).replace(/\s+/g, ' ').trim();
        if (s) cells.push(s);
      });
      if (cells.length) lines.push(cells.join(' | '));
    });
  }
  return lines.join('\n');
}

/** PDF, DOCX veya XLSX tamponundan satır satır düz metin çıkarır. */
export async function extractText(buffer: Buffer, mimeOrExt: string, llm?: LlmProvider): Promise<string> {
  const kind = normalizeMimeOrExt(mimeOrExt);
  if (!kind) throw new HttpError(415, UNSUPPORTED_FILE_MSG);
  if (kind === TEMPLATE_MIME.PDF) return extractPdfText(buffer, llm);
  if (kind === TEMPLATE_MIME.DOCX) return extractDocxText(buffer);
  return extractXlsxText(buffer);
}

const PII_PATTERNS: [RegExp, string][] = [
  // IBAN (TR + 24 hane, boşluklu veya tireli olabilir)
  [/\bTR(?:\s*-?\s*\d){24}\b/gi, '[IBAN]'],
  // E-posta adresi
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[E_POSTA]'],
  // GG.AA.YYYY, GG/AA/YYYY, GG-AA-YYYY ve YYYY-AA-GG tarihler
  [/\b(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\d{2}\b/g, '[TARIH]'],
  [/\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g, '[TARIH]'],
  // Telefon (+90 / 0090, 0 5xx / 0 2xx, 10 hane 5xx; 11 haneli TCKN ile çakışmaz)
  [
    /(?<!\d)(?:(?:\+90|0090)[\s.-]*\(?[2-58]\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}|0[\s.-]*\(?[2-58]\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}|\(?5\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2})(?!\d)/g,
    '[TELEFON]',
  ],
  // T.C. kimlik no (11 hane, 0 ile başlamaz)
  [/(?<!\d)[1-9]\d{10}(?!\d)/g, '[TC_KIMLIK]'],
  // 9–12 haneli öğrenci veya vergi numaraları
  [/(?<!\d)\d{9,12}(?!\d)/g, '[NUMARA]'],
];

/** Kural tabanlı kişisel bilgi temizliği: eşleşen tüm alanları maskeler ve toplam sayıyı döndürür. */
export function scrubPii(text: string): { text: string; removed: number } {
  let out = text;
  let removed = 0;
  for (const [pattern, replacement] of PII_PATTERNS) {
    out = out.replace(pattern, () => {
      removed++;
      return replacement;
    });
  }
  return { text: out, removed };
}

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Kurum ve belge adlarında geçen, kişisel olmayan sözcükler: doldurulmuş değerlerde geçse de sızıntı sayılmaz. */
const INSTITUTIONAL_WORDS = new Set(
  [
    'balıkesir', 'üniversitesi', 'mühendislik', 'fakültesi', 'bilgisayar', 'mühendisliği', 'bölümü', 'staj', 'stajı',
    'zorunlu', 'yaz', 'dönem', 'içi', 'ltd', 'şti', 'ticaret', 'sanayi', 'limited', 'şirketi', 'anonim', 'yazılım',
    'bilişim', 'teknolojileri', 'hizmetleri', 'türkiye', 'evet', 'hayır', 'pekiyi', 'iyi', 'orta', 'başarılı',
    'başarısız', 'yok', 'var', 'dahil', 'değil', 'ücretsiz', 'ücretli',
  ].map((w) => w.toLocaleLowerCase('tr-TR')),
);

/**
 * Özgün metindeki doldurulmuş değerlerin ("Etiket: değer", "Etiket | değer") büyük harfle başlayan sözcükleri:
 * çoğunlukla kişi, firma ve yer adlarıdır. LLM çıktısında bunlardan biri geçerse değer sahtesiyle değiştirilir.
 */
function filledNameTokens(originalText: string, structural: string[]): Set<string> {
  const tokens = new Set<string>();
  for (const line of originalText.split(/\r?\n/)) {
    const m = /^\s*([^:|]{2,60}?)\s*[:|]\s*(.+)$/.exec(line);
    if (!m) continue;
    for (const part of m[2]!.split('|')) {
      for (const w of part.match(/\p{Lu}[\p{L}]{2,}/gu) ?? []) {
        const lw = w.toLocaleLowerCase('tr-TR');
        if (INSTITUTIONAL_WORDS.has(lw) || structural.some((st) => st.includes(lw))) continue;
        tokens.add(lw);
      }
    }
  }
  return tokens;
}

/**
 * Son savunma katmanı: LLM çıktısındaki tüm alanlarda tekrar scrubPii çalıştırır;
 * özgün metinde birebir geçen ve başlık/etiket olmayan 4+ karakterlik değer ya da paragrafları
 * sahte değerle değiştirir.
 */
export function guardStructure(
  structure: TemplateStructure,
  originalText: string,
): { structure: TemplateStructure; replaced: number } {
  let replaced = 0;
  const normOrig = normalizeWs(originalText).toLocaleLowerCase('tr-TR');

  const structuralLower = [
    structure.title,
    ...structure.headings,
    ...structure.fields.map((f) => f.label),
  ]
    .map((s) => normalizeWs(s).toLocaleLowerCase('tr-TR'))
    .filter(Boolean);

  const isInstitutional = (normVal: string) =>
    (normVal.match(/[\p{L}]+/gu) ?? []).every((w) => INSTITUTIONAL_WORDS.has(w));
  const isStructural = (normVal: string) => isInstitutional(normVal) || structuralLower.some((st) => st.includes(normVal));
  const nameTokens = filledNameTokens(
    originalText,
    structure.fields.map((f) => normalizeWs(f.label).toLocaleLowerCase('tr-TR')),
  );
  const leaksName = (text: string) =>
    (text.toLocaleLowerCase('tr-TR').match(/[\p{L}]{3,}/gu) ?? []).some((w) => nameTokens.has(w));

  const titleScrub = scrubPii(normalizeWs(structure.title));
  replaced += titleScrub.removed;

  const headings = structure.headings
    .map((h) => {
      const s = scrubPii(normalizeWs(h));
      replaced += s.removed;
      if (leaksName(s.text)) {
        replaced += 1;
        return '';
      }
      return s.text;
    })
    .filter(Boolean);

  const fields = structure.fields
    .map((f) => {
      const labelScrub = scrubPii(normalizeWs(f.label));
      replaced += labelScrub.removed;
      const cleanLabel = labelScrub.text;

      let sample = normalizeWs(f.sample);
      const normVal = sample.toLocaleLowerCase('tr-TR');
      const normLabel = normalizeWs(f.label).toLocaleLowerCase('tr-TR');

      let verbatimHit = false;
      if (
        (normVal.length > 4 && normOrig.includes(normVal) && normVal !== normLabel && !isStructural(normVal)) ||
        leaksName(sample)
      ) {
        sample = fakeSampleForLabel(cleanLabel);
        replaced += 1;
        verbatimHit = true;
      }

      // Kural tabanlı temizlikte yakalanan değer, yer tutucu yerine etikete uygun sahte değerle değişir.
      if (!verbatimHit && scrubPii(sample).removed > 0) {
        sample = fakeSampleForLabel(cleanLabel);
        replaced += 1;
      }

      return { label: cleanLabel, sample };
    })
    .filter((f) => f.label.length > 0);

  const paragraphs = structure.paragraphs
    .map((p) => {
      let text = normalizeWs(p);
      const normVal = text.toLocaleLowerCase('tr-TR');

      let verbatimHit = false;
      if ((normVal.length > 4 && normOrig.includes(normVal) && !isStructural(normVal)) || leaksName(text)) {
        text = 'Örnek belge metni (özgün içerik gizlilik nedeniyle sahte metinle değiştirildi).';
        replaced += 1;
        verbatimHit = true;
      }

      const pScrub = scrubPii(text);
      text = pScrub.text;
      if (!verbatimHit && pScrub.removed > 0) replaced += pScrub.removed;

      return text;
    })
    .filter(Boolean);

  return {
    structure: {
      title: (leaksName(titleScrub.text) ? '' : titleScrub.text) || 'Örnek Staj Belgesi',
      headings,
      fields,
      paragraphs,
    },
    replaced,
  };
}

export interface ProcessUploadInput {
  buffer: Buffer;
  /** Yalnız uzantı kontrolü gerekirse kullanılır; hiçbir yere kaydedilmez veya loglanmaz. */
  filename?: string;
  kind: SampleKind;
}

export interface ProcessUploadResult {
  structure: TemplateStructure;
  piiRemoved: number;
  guardReplaced: number;
  sourceMime: TemplateSourceMime;
}

/**
 * Yüklenen belgeden metin çıkarır, kişisel bilgileri temizler, LLM ile yapıyı çıkarır
 * ve son savunmadan geçirir. Ham metin ve dosya adı kalıcı olarak saklanmaz.
 */
export async function processUpload(input: ProcessUploadInput, llm: LlmProvider): Promise<ProcessUploadResult> {
  const sourceMime = await detectTemplateMime(input.buffer);
  const originalText = await extractText(input.buffer, sourceMime, llm);
  if (!originalText.trim()) throw new HttpError(422, 'Belgeden metin okunamadı');

  const scrubbed = scrubPii(originalText);
  const rawStructure = await llm.extractTemplate({ kind: input.kind, text: scrubbed.text });
  const guarded = guardStructure(rawStructure, originalText);

  const title = guarded.structure.title.trim() || `${SAMPLE_KIND_LABELS[input.kind]} (Örnek)`;
  return {
    structure: { ...guarded.structure, title },
    piiRemoved: scrubbed.removed,
    guardReplaced: guarded.replaced,
    sourceMime,
  };
}
