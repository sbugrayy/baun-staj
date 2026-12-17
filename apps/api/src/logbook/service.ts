import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  analyzeLogbook,
  type ApplicationForm,
  type LogbookContext,
  type LogbookReport,
} from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { pdfToImages } from '../lib/documents.js';
import type { LlmProvider } from '../llm/types.js';

const run = promisify(execFile);

/** Taranmış defterde AI'a gönderilecek en fazla sayfa görüntüsü. */
export const LOGBOOK_IMAGE_PAGES = 6;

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

/**
 * Defteri inceler: kural denetimi (tarih/gün/kopya) her zaman çalışır, AI özeti ayrıca istenir.
 * AI hata verirse rapor yine kaydedilir; komisyon "yeniden incele" ile tekrar deneyebilir.
 */
export async function reviewLogbook(deps: ReviewDeps, logbookId: string): Promise<LogbookReport> {
  const { sql, llm } = deps;
  const [lb] = await sql<{ path: string; version: number; form: ApplicationForm; fullName: string; studentNo: string }[]>`
    SELECT l.storage_path AS path, l.version, a.form, u.full_name AS "fullName", u.student_no AS "studentNo"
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
  const analysis = analyzeLogbook({ text, pageCount, ctx, holidays: [...holidays] });

  const scanned = text.trim().length < 50;
  let images: Awaited<ReturnType<typeof pdfToImages>> = [];
  if (scanned) {
    try {
      images = await pdfToImages(lb.path, LOGBOOK_IMAGE_PAGES);
    } catch (err) {
      deps.log('Defter sayfaları görüntüye çevrilemedi', err);
    }
  }

  let ai: LogbookReport['ai'] = null;
  let aiError: string | undefined;
  try {
    ai = await llm.summarizeLogbook({
      text: scanned ? '' : text,
      images,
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
    model: llm.name === 'mock' ? 'mock' : scanned ? llm.visionModel : llm.textModel,
    usedImages: scanned && images.length > 0,
    createdAt: deps.now().toISOString(),
  };
  await sql.begin(async (tx) => {
    await tx`INSERT INTO logbook_reviews (logbook_id, version, report, model) VALUES (${logbookId}, ${lb.version}, ${tx.json(report as never)}, ${report.model})`;
    await tx`UPDATE logbooks SET page_count = ${analysis.pageCount || null} WHERE id = ${logbookId}`;
  });
  return report;
}

/** Bildirimde kısa kalsın diye uyarıları sayar. */
export function reportHeadline(report: LogbookReport): string {
  const w = report.analysis.warnings.filter((x) => x.severity === 'uyari').length;
  const i = report.analysis.warnings.length - w;
  const parts = [w ? `${w} uyarı` : 'tarih/gün uyarısı yok', i ? `${i} bilgi notu` : ''].filter(Boolean);
  return `Ön inceleme: ${parts.join(', ')}${report.ai ? '' : ' (AI özeti üretilemedi)'}.`;
}
