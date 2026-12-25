import type { ApplicationForm, EvaluationReport } from '@baun-staj/shared';
import type { Tx } from '../db.js';
import { fileExists, LOST_FILE } from '../lib/files.js';
import { JobError, JobQueue, type JobQueueOptions, type QueueJob } from '../lib/job-queue.js';
import { notify, notifyRole } from '../lib/notify.js';
import { buildEvaluationReport, notifyEvaluationIssues, refreshLogbookDays } from './evaluation.js';
import { buildLogbookReview, type LogbookReview, reportHeadline, type ReviewDeps, saveLogbookReview } from './service.js';

type Job = QueueJob & { applicationId: string; file: string } & ({ kind: 'defter' } | { kind: 'sicil' });
type Result = { kind: 'defter'; review: LogbookReview } | { kind: 'sicil'; report: EvaluationReport };

interface AppInfo {
  studentId: string;
  studentName: string;
  studentNo: string | null;
  form: ApplicationForm;
}

/**
 * Staj defteri ve sicil fişi incelemesi kuyruğu. İşler `logbooks` ve `evaluation_forms` satırlarında durur
 * (review_requested_at dolu). Yükleyen kişi beklemez; sonuç sayfada görünür ve bildirim gider.
 *
 * Yeni dosya yüklenirse satırın review_started_at'i sıfırlanır; eski dosyanın süren incelemesinin sonucu yazılmaz.
 * İnceleme tamamlanamazsa review_error yazılır, komisyon "Yeniden incele" diyebilir. AI karar vermez.
 */
export class ReviewQueue extends JobQueue<Job, Result> {
  constructor(
    private readonly deps: ReviewDeps,
    opts: JobQueueOptions,
  ) {
    super('İnceleme', opts);
  }

  private table(job: Job) {
    return this.deps.sql(job.kind === 'defter' ? 'logbooks' : 'evaluation_forms');
  }

  protected async claim(): Promise<Job | undefined> {
    const { sql } = this.deps;
    const waiting = (t: string) => sql`
      ${sql(t)}.review_requested_at IS NOT NULL
      AND (${sql(t)}.review_started_at IS NULL OR ${sql(t)}.review_started_at < now() - ${this.staleMs} * interval '1 millisecond')`;
    const claimed = sql`review_started_at = date_trunc('milliseconds', now()), review_attempts = review_attempts + 1`;
    const returning = sql`id, application_id AS "applicationId", storage_path AS file, review_started_at AS "startedAt", review_attempts AS attempts`;
    const [logbook] = await sql<Job[]>`
      UPDATE logbooks SET ${claimed}
      WHERE id = (SELECT id FROM logbooks WHERE ${waiting('logbooks')} ORDER BY review_requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING 'defter' AS kind, ${returning}`;
    if (logbook) return logbook;
    // Sicil fişi defterdeki gün sayısıyla karşılaştırılır (E09): aynı stajın defter incelemesi bitmeden alınmaz
    const [evaluation] = await sql<Job[]>`
      UPDATE evaluation_forms SET ${claimed}
      WHERE id = (
        SELECT id FROM evaluation_forms
        WHERE ${waiting('evaluation_forms')}
          AND NOT EXISTS (SELECT 1 FROM logbooks l WHERE l.application_id = evaluation_forms.application_id AND l.review_requested_at IS NOT NULL)
        ORDER BY review_requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING 'sicil' AS kind, ${returning}`;
    return evaluation;
  }

  protected async release(job: Job): Promise<void> {
    await this.deps.sql`
      UPDATE ${this.table(job)} SET review_started_at = NULL, review_attempts = greatest(review_attempts - 1, 0)
      WHERE id = ${job.id} AND review_started_at = ${job.startedAt}`;
  }

  protected async execute(job: Job): Promise<Result> {
    // Dosyası kaybolmuş belgeyi incelemek boş bir raporu öncekinin üzerine yazar
    if (!(await fileExists(job.file))) throw new JobError(LOST_FILE(job.kind === 'defter' ? 'Staj defteri' : 'Sicil fişi'));
    return job.kind === 'defter'
      ? { kind: 'defter', review: await buildLogbookReview(this.deps, job.id) }
      : { kind: 'sicil', report: await buildEvaluationReport(this.deps, job.applicationId) };
  }

  protected async finish(job: Job, result: Result): Promise<void> {
    const { sql } = this.deps;
    if (result.kind === 'defter') {
      const done = await sql.begin(async (tx) => {
        const row = await this.close(tx, job, null);
        if (!row) return;
        await saveLogbookReview(tx, job.id, result.review);
        return { notify: row.notify, mismatch: await refreshLogbookDays(tx, job.applicationId) };
      });
      if (done?.mismatch) await this.announceMismatch(job, done.mismatch);
      if (done?.notify) await this.announceLogbook(job, reportHeadline(result.review.report));
      return;
    }
    const saved = await sql.begin(async (tx) => {
      const rows = await tx`
        UPDATE evaluation_forms SET ai_report = ${tx.json(result.report as never)}, ai_reviewed_at = now(),
          review_requested_at = NULL, review_started_at = NULL, review_error = NULL
        WHERE id = ${job.id} AND review_started_at = ${job.startedAt} RETURNING id`;
      return rows.length ? { mismatch: await refreshLogbookDays(tx, job.applicationId) } : undefined;
    });
    if (!saved) return;
    if (saved.mismatch) await this.announceMismatch(job, saved.mismatch);
    const a = await this.info(job.applicationId);
    if (a) await notifyEvaluationIssues(sql, job.applicationId, `${a.form.fullName || a.studentName} (${a.form.studentNo || a.studentNo})`, result.report);
  }

  protected async fail(job: Job, reason: string): Promise<void> {
    const { sql } = this.deps;
    const row = await this.close(sql, job, reason);
    if (!row) return;
    if (job.kind === 'defter') {
      if (row.notify) await this.announceLogbook(job, 'Ön inceleme tamamlanamadı; komisyon defteri elle inceleyecek ya da yeniden inceletecek.');
      return;
    }
    const a = await this.info(job.applicationId);
    await notifyRole(sql, 'komisyon', 'Sicil fişi incelenemedi', `${a?.studentName ?? 'Öğrenci'}: ${reason} Fişi elle inceleyin ya da “Yeniden incele” deyin.`, `/basvurular/${job.applicationId}`);
  }

  private async announceMismatch(job: Job, message: string): Promise<void> {
    const a = await this.info(job.applicationId);
    await notifyRole(this.deps.sql, 'komisyon', 'Defter ile sicil fişi uyuşmuyor', `${a?.studentName ?? 'Öğrenci'}: ${message}`, `/basvurular/${job.applicationId}`);
  }

  /** İşi kapatır; iş hâlâ bu işçininse satırı döndürür. Bildirim yalnız defter hâlâ karar bekliyorsa gerekir. */
  private async close(sql: Tx, job: Job, error: string | null): Promise<{ notify: boolean } | undefined> {
    if (job.kind === 'sicil') {
      const [row] = await sql<{ notify: boolean }[]>`
        UPDATE evaluation_forms SET review_requested_at = NULL, review_started_at = NULL, review_error = ${error}
        WHERE id = ${job.id} AND review_started_at = ${job.startedAt} RETURNING true AS notify`;
      return row;
    }
    const [row] = await sql<{ notify: boolean }[]>`
      UPDATE logbooks l SET review_requested_at = NULL, review_started_at = NULL, review_error = ${error}, review_notify = false
      FROM (SELECT id, review_notify FROM logbooks WHERE id = ${job.id} FOR UPDATE) old
      WHERE l.id = old.id AND l.review_started_at = ${job.startedAt}
      RETURNING old.review_notify AND l.status = 'komisyon_bekliyor' AS notify`;
    return row;
  }

  private async info(applicationId: string): Promise<AppInfo | undefined> {
    const [a] = await this.deps.sql<AppInfo[]>`
      SELECT a.student_id AS "studentId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo"
      FROM applications a JOIN users u ON u.id = a.student_id WHERE a.id = ${applicationId}`;
    return a;
  }

  private async announceLogbook(job: Job, headline: string): Promise<void> {
    const { sql } = this.deps;
    const a = await this.info(job.applicationId);
    if (!a) return;
    const link = `/basvurular/${job.applicationId}`;
    await notify(
      sql,
      a.studentId,
      'Staj defteriniz alındı',
      `Defteriniz komisyon incelemesine gönderildi. ${headline} Uyarıları başvuru sayfanızda görebilir, gerekirse komisyon karar vermeden defteri yeniden yükleyebilirsiniz.`,
      link,
    );
    await notifyRole(sql, 'komisyon', 'Staj defteri yüklendi', `${a.studentName} (Staj-${a.form.internshipNo}, ${a.form.companyName}) defterini yükledi. ${headline}`, link);
  }
}
