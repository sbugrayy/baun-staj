import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  analyzeLogbook,
  type ApplicationForm,
  crossLogbookMatches,
  extractEntries,
  foldTr,
  pagesMissingSignature,
  type LogbookContext,
  type LogbookReport,
} from '@baun-staj/shared';
import type { Sql, Tx } from '../db.js';
import { pdfToImages } from '../lib/documents.js';
import type { LlmProvider } from '../llm/types.js';

const run = promisify(execFile);

/** Okuma da yapılamazsa özet için AI'a gönderilecek en fazla sayfa görüntüsü. */
export const LOGBOOK_IMAGE_PAGES = 6;
/** Taranmış defterde metne çevrilecek en fazla sayfa ve bir istekte gönderilen sayfa (Evren: istek başına en fazla 8 görsel). */
export const LOGBOOK_OCR_MAX_PAGES = 45;
export const LOGBOOK_OCR_BATCH = 6;

/** PDF'in metnini (okuma sırasıyla) ve sayfa sayısını çıkarır. pdftotext her sayfanın sonuna \f koyar. */
export async function readPdfText(file: string): Promise<{ text: string; pageCount: number }> {
  const { stdout } = await run('pdftotext', ['-enc', 'UTF-8', file, '-'], { maxBuffer: 50 * 1024 * 1024, timeout: 60_000 });
  const pages = stdout.split('\f');
  if (pages.length > 1 && pages[pages.length - 1]!.trim() === '') pages.pop();
  return { text: stdout.replace(/\f/g, '\n'), pageCount: Math.max(1, pages.length) };
}

export function logbookContext(form: ApplicationForm, fullName: string, studentNo: string): LogbookContext {
  return {
    fullName: form.fullName || fullName,
    studentNo: form.studentNo || studentNo,
    companyName: form.companyName,
    startDate: form.startDate,
    endDate: form.endDate,
    declaredDays: form.declaredDays,
    saturdayIncluded: form.saturdayIncluded,
    selectedWeekdays: form.internshipType === 'donem_ici' ? form.selectedWeekdays : undefined,
  };
}

export interface ReviewDeps {
  sql: Sql;
  llm: LlmProvider;
  now: () => Date;
  log: (msg: string, err?: unknown) => void;
}

export interface LogbookReview {
  version: number;
  report: LogbookReport;
  pageCount: number | null;
  extractedText: string | null;
}

/**
 * Defteri inceler ve raporu kaydeder (seed için; sunucuda aynı iş ReviewQueue ile arka planda yürür).
 */
export async function reviewLogbook(deps: ReviewDeps, logbookId: string): Promise<LogbookReport> {
  const review = await buildLogbookReview(deps, logbookId);
  await deps.sql.begin((tx) => saveLogbookReview(tx, logbookId, review));
  return review.report;
}

export async function saveLogbookReview(tx: Tx, logbookId: string, r: LogbookReview): Promise<void> {
  await tx`INSERT INTO logbook_reviews (logbook_id, version, report, model) VALUES (${logbookId}, ${r.version}, ${tx.json(r.report as never)}, ${r.report.model})`;
  await tx`UPDATE logbooks SET page_count = ${r.pageCount}, extracted_text = ${r.extractedText} WHERE id = ${logbookId}`;
}

/**
 * Defteri inceler: kural denetimi (tarih/gün/kopya) her zaman çalışır, AI özeti ayrıca istenir.
 * AI hata verirse rapor yine döner; komisyon "yeniden incele" ile tekrar deneyebilir.
 */
export async function buildLogbookReview(deps: ReviewDeps, logbookId: string): Promise<LogbookReview> {
  const { sql, llm } = deps;
  const [lb] = await sql<{ path: string; version: number; form: ApplicationForm; fullName: string; studentNo: string; studentId: string }[]>`
    SELECT l.storage_path AS path, l.version, a.form, u.full_name AS "fullName", u.student_no AS "studentNo", a.student_id AS "studentId"
    FROM logbooks l JOIN applications a ON a.id = l.application_id JOIN users u ON u.id = a.student_id
    WHERE l.id = ${logbookId}`;
  if (!lb) throw new Error('Defter bulunamadı');

  const ctx = logbookContext(lb.form, lb.fullName, lb.studentNo ?? '');
  const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays ORDER BY date`;
  let text = '';
  let pageCount = 0;
  try {
    ({ text, pageCount } = await readPdfText(lb.path));
  } catch (err) {
    deps.log('Defter metni çıkarılamadı', err);
  }
  // Taranmış / telefonla çekilmiş defter (CamScanner vb.): metin katmanı yok. Sayfaları görüntüye çevirip AI ile metne dönüştür.
  const scanned = text.trim().length < 50;
  let images: Awaited<ReturnType<typeof pdfToImages>> = [];
  let textSource: NonNullable<LogbookReport['textSource']> = scanned ? 'yok' : 'pdf';
  let ocrPages = 0;
  if (scanned) {
    const pages = Math.min(Math.max(pageCount, 1), LOGBOOK_OCR_MAX_PAGES);
    const parts: string[] = [];
    for (let first = 1; first <= pages; first += LOGBOOK_OCR_BATCH) {
      const n = Math.min(LOGBOOK_OCR_BATCH, pages - first + 1);
      let batch: typeof images = [];
      try {
        batch = await pdfToImages(lb.path, n, { firstPage: first, dpi: 110, jpeg: true });
      } catch (err) {
        deps.log('Defter sayfaları görüntüye çevrilemedi', err);
        break;
      }
      if (first === 1) images = batch.slice(0, LOGBOOK_IMAGE_PAGES);
      try {
        const t = await llm.transcribePages(batch, first);
        if (t.trim()) {
          parts.push(t);
          ocrPages += batch.length;
        }
      } catch (err) {
        deps.log(`Defter sayfaları ${first}-${first + n - 1} okunamadı`, err);
      }
    }
    const ocrText = parts.join('\n');
    if (ocrText.trim().length >= 50) {
      text = ocrText;
      textSource = 'ai_okuma';
    }
  }

  const analysis = analyzeLogbook({ text: textSource === 'yok' ? '' : text, pageCount, ctx, holidays: [...holidays] });
  if (textSource === 'ai_okuma') {
    analysis.warnings.unshift({
      code: 'D11',
      severity: 'bilgi',
      title: 'Taranmış defter, metin görüntüden okundu',
      message: `Defterde metin katmanı yok (tarama ya da fotoğraf). ${ocrPages} sayfa AI ile okunarak denetlendi${
        pageCount > LOGBOOK_OCR_MAX_PAGES ? `; ilk ${LOGBOOK_OCR_MAX_PAGES} sayfa okundu, kalanı elle kontrol edilmeli` : ''
      }. El yazısında tarih okuma hatası olabilir; uyarıları defterle karşılaştırın.`,
    });
  }

  if (textSource === 'ai_okuma') {
    const sig = pagesMissingSignature(text);
    if (sig.unsigned.length || sig.unstamped.length) {
      const parts = [
        sig.unsigned.length ? `imza görünmeyen sayfalar: ${sig.unsigned.join(', ')}` : '',
        sig.unstamped.length ? `kaşe görünmeyen sayfalar: ${sig.unstamped.join(', ')}` : '',
      ].filter(Boolean);
      analysis.warnings.push({
        code: 'D12',
        severity: 'uyari',
        title: 'Sayfada imza veya kaşe yok',
        message: `Günlük kayıt bulunan ${sig.checked} sayfadan ${parts.join('; ')}. Her sayfa staj sorumlusunca imzalanıp kaşelenmeli.`,
      });
    }
  }

  // Aynı işyerinde staj yapan diğer öğrencilerin defterleriyle karşılaştır (kopya şüphesi)
  if (textSource !== 'yok') {
    try {
      // Metin karşılaştırmadan önce yazılır: aynı anda incelenen iki defterden en az biri diğerini görür
      await sql`UPDATE logbooks SET extracted_text = ${text.slice(0, 500_000)} WHERE id = ${logbookId} AND version = ${lb.version}`;
      const key = companyKey(ctx.companyName);
      const others = await sql<{ applicationId: string; companyName: string; text: string }[]>`
        SELECT a.id AS "applicationId", a.form->>'companyName' AS "companyName", l.extracted_text AS text
        FROM logbooks l JOIN applications a ON a.id = l.application_id
        WHERE l.id <> ${logbookId} AND a.student_id <> ${lb.studentId} AND l.extracted_text IS NOT NULL`;
      const mine = extractEntries(text);
      const related: string[] = [];
      let most = 0;
      for (const o of others.filter((x) => companyKey(x.companyName) === key)) {
        const n = crossLogbookMatches(mine, extractEntries(o.text)).length;
        if (n >= 3) {
          related.push(o.applicationId);
          most = Math.max(most, n);
        }
      }
      if (related.length) {
        analysis.warnings.push({
          code: 'D13',
          severity: 'uyari',
          title: 'Başka öğrencinin defteriyle aynı kayıtlar',
          message: `Aynı işyerinde staj yapan ${related.length} öğrencinin defteriyle ${most} günlük kayıt neredeyse aynı. Komisyon defterleri karşılaştırmalı.`,
          related,
        });
      }
    } catch (err) {
      deps.log('Defterler arası karşılaştırma yapılamadı', err);
    }
  }

  let ai: LogbookReport['ai'] = null;
  let aiError: string | undefined;
  try {
    ai = await llm.summarizeLogbook({
      text: textSource === 'yok' ? '' : text,
      images: textSource === 'yok' ? images : [],
      ctx,
      ruleWarnings: analysis.warnings.map((w) => `${w.title}: ${w.message}`),
    });
  } catch (err) {
    deps.log('Defter AI özeti başarısız', err);
    aiError = 'AI özeti şu an üretilemedi. Kural denetimi sonuçları aşağıda; komisyon “Yeniden incele” ile tekrar deneyebilir.';
  }

  const report: LogbookReport = {
    analysis,
    ai,
    aiError,
    model: llm.name === 'mock' ? 'mock' : textSource === 'pdf' ? llm.textModel : llm.visionModel,
    usedImages: scanned && images.length > 0,
    textSource,
    ocrPages: ocrPages || undefined,
    createdAt: deps.now().toISOString(),
  };
  return {
    version: lb.version,
    report,
    pageCount: analysis.pageCount || null,
    extractedText: textSource === 'yok' ? null : text.slice(0, 500_000),
  };
}

/** İşyeri adını karşılaştırma için sadeleştirir (şirket türü ekleri atılır). */
export function companyKey(name: string): string {
  return foldTr(name)
    .replace(/\b(a\.?\s?s|ltd|sti|san|tic|anonim|sirketi|limited|ve)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Bildirimde kısa kalsın diye uyarıları sayar. */
export function reportHeadline(report: LogbookReport): string {
  const w = report.analysis.warnings.filter((x) => x.severity === 'uyari').length;
  const i = report.analysis.warnings.length - w;
  const parts = [w ? `${w} uyarı` : 'tarih/gün uyarısı yok', i ? `${i} bilgi notu` : ''].filter(Boolean);
  return `Ön inceleme: ${parts.join(', ')}${report.ai ? '' : ' (AI özeti üretilemedi)'}.`;
}
