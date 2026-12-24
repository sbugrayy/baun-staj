import {
  type ApplicationForm,
  compareEvaluationForm,
  DEFAULT_LOGBOOK_DEADLINE,
  type EvaluationReport,
  isValidMonthDay,
  logbookDeadline,
  OPTIONAL_RULES,
  type OptionalRule,
} from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { loadImages } from '../lib/documents.js';
import { notifyRole } from '../lib/notify.js';
import { logbookContext, readPdfText, type ReviewDeps } from './service.js';

/** Defter son teslim günü (AA-GG), settings.defter_son_teslim; yoksa 31 Ekim. */
export async function logbookDeadlineSetting(sql: Sql): Promise<string> {
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM settings WHERE key = 'defter_son_teslim'`;
  return typeof row?.value === 'string' && isValidMonthDay(row.value) ? row.value : DEFAULT_LOGBOOK_DEADLINE;
}

/** Öğrencinin defter son teslim tarihi: komisyonun verdiği uzatma, yoksa ayardaki gün. */
export function effectiveDeadline(endDate: string, mmdd: string, extendedTo: string | null): string {
  const base = logbookDeadline(endDate, mmdd);
  return extendedTo && extendedTo > base ? extendedTo : base;
}

/** Komisyonun açtığı ek kurallar (settings.ek_kurallar). */
export async function enabledOptionalRules(sql: Sql): Promise<Set<OptionalRule>> {
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM settings WHERE key = 'ek_kurallar'`;
  // Ayar hiç yoksa hepsi açık (Buğra onayı, 2026-12-17)
  const list = Array.isArray(row?.value) ? row.value : Object.keys(OPTIONAL_RULES);
  return new Set(list.filter((x): x is OptionalRule => typeof x === 'string' && x in OPTIONAL_RULES));
}

/** Sicil fişini inceler ve raporu kaydeder (seed için; sunucuda aynı iş ReviewQueue ile arka planda yürür). */
export async function reviewEvaluation(deps: ReviewDeps, applicationId: string): Promise<EvaluationReport> {
  const report = await buildEvaluationReport(deps, applicationId);
  await deps.sql`UPDATE evaluation_forms SET ai_report = ${deps.sql.json(report as never)}, ai_reviewed_at = now() WHERE application_id = ${applicationId}`;
  return report;
}

/** Raporda sorun varsa komisyona bildirir. */
export async function notifyEvaluationIssues(sql: Sql, applicationId: string, student: string, report: EvaluationReport): Promise<void> {
  const issues = [...report.warnings.filter((w) => w.severity === 'uyari').map((w) => `${w.title}: ${w.message}`), ...report.concerns];
  if (!issues.length) return;
  await notifyRole(
    sql,
    'komisyon',
    'Sicil fişinde dikkat edilecek nokta',
    [`${student} sicil fişini AI inceledi:`, ...issues.slice(0, 6).map((i) => `• ${i}`)].join('\n'),
    `/basvurular/${applicationId}`,
  );
}

/**
 * Sicil fişini AI ile okur ve başvuruyla karşılaştırır.
 * AI hata verirse rapor yine döner; komisyon "Yeniden incele" diyebilir.
 */
export async function buildEvaluationReport(deps: ReviewDeps, applicationId: string): Promise<EvaluationReport> {
  const { sql, llm } = deps;
  const [row] = await sql<{ path: string; mime: string; form: ApplicationForm; fullName: string; studentNo: string; sealed: boolean | null; logbookDays: number | null }[]>`
    SELECT e.storage_path AS path, e.mime_type AS mime, a.form, u.full_name AS "fullName", u.student_no AS "studentNo",
           e.envelope_sealed AS sealed,
           (SELECT (r.report->'analysis'->>'validEntryDays')::int FROM logbooks l JOIN logbook_reviews r ON r.logbook_id = l.id
             WHERE l.application_id = a.id AND r.version = l.version AND (r.report->'analysis'->>'textChars')::int >= 50 ORDER BY r.created_at DESC LIMIT 1) AS "logbookDays"
    FROM evaluation_forms e JOIN applications a ON a.id = e.application_id JOIN users u ON u.id = a.student_id
    WHERE e.application_id = ${applicationId}`;
  if (!row) throw new Error('Sicil fişi bulunamadı');
  const ctx = logbookContext(row.form, row.fullName, row.studentNo ?? '');

  let text = '';
  if (row.mime === 'application/pdf') {
    try {
      text = (await readPdfText(row.path)).text;
    } catch (err) {
      deps.log('Sicil fişi metni çıkarılamadı', err);
    }
  }
  let images: Awaited<ReturnType<typeof loadImages>> = [];
  try {
    images = await loadImages(row.path, row.mime);
  } catch (err) {
    deps.log('Sicil fişi görüntüye çevrilemedi', err);
  }

  const report: EvaluationReport = {
    extract: null,
    concerns: [],
    warnings: [],
    model: llm.name === 'mock' ? 'mock' : llm.visionModel,
    createdAt: deps.now().toISOString(),
  };
  try {
    const r = await llm.reviewEvaluationForm({ images, text, ctx });
    report.extract = r.extract;
    report.concerns = r.concerns;
    report.warnings = compareEvaluationForm(r.extract, ctx, await enabledOptionalRules(sql), {
      logbookDays: row.logbookDays,
      envelopeSealed: row.sealed,
    });
  } catch (err) {
    if (row.sealed === false) report.warnings = compareEvaluationForm({} as never, ctx, new Set(), { envelopeSealed: false }).filter((w) => w.code === 'E10');
    deps.log('Sicil fişi AI incelemesi başarısız', err);
    report.aiError = 'AI sicil fişini şu an okuyamadı. Fişi elle inceleyin ya da “Yeniden incele” deyin.';
  }

  return report;
}
