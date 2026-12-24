import { applicationFormSchema, type ApplicationStatus, type CheckReport, type DocumentKind, toIso } from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { notify, notifyRole } from '../lib/notify.js';
import { inspectPdf, type PdfInspection } from '../lib/pdf-inspect.js';
import type { LlmProvider } from '../llm/types.js';
import { runCheck } from './engine.js';
import type { Checklist } from './load.js';
import type { CalendarEvent, CheckDocument } from './rules.js';

/** Bir resim bu kadar farklı başvuruda varsa şablonun parçası (logo vb.) sayılır, tekrar sayılmaz. */
const TEMPLATE_IMAGE_MIN_APPS = 5;

/** Yarım kalan bir iş (sunucu yeniden başladı) en çok bu kadar kez yeniden denenir. */
const MAX_ATTEMPTS = 3;

/**
 * PDF'i inceler, ayrı eklenmiş resimlerin özetlerini kaydeder ve başka başvurularda
 * birebir tekrar edenleri bulur (madde 19, 20, 22: "aynı görüntü başka belgelerde tekrar etmez").
 */
export async function inspectAndRecord(sql: Sql, applicationId: string, doc: CheckDocument): Promise<PdfInspection | null> {
  const p = await inspectPdf(doc.path);
  if (!p) return null;
  await sql`DELETE FROM document_image_hashes WHERE application_id = ${applicationId} AND kind = ${doc.kind}`;
  const imgs = p.overlayImages.filter((i) => i.sha256);
  for (const i of imgs) {
    await sql`
      INSERT INTO document_image_hashes (application_id, kind, page, sha256, width, height)
      VALUES (${applicationId}, ${doc.kind}, ${i.page}, ${i.sha256}, ${i.width}, ${i.height}) ON CONFLICT DO NOTHING`;
  }
  const hashes = [...new Set(imgs.map((i) => i.sha256))];
  const rows = hashes.length
    ? await sql<{ sha256: string; n: number }[]>`
        SELECT sha256, count(DISTINCT application_id)::int AS n FROM document_image_hashes
        WHERE sha256 IN ${sql(hashes)} AND application_id <> ${applicationId} GROUP BY sha256`
    : [];
  const duplicates = rows
    .filter((r) => r.n > 0 && r.n < TEMPLATE_IMAGE_MIN_APPS)
    .map((r) => ({ sha256: r.sha256, otherApplications: r.n }));
  return { ...p, duplicates };
}

/** AI ret bildirimi: engelleyici hataları gerekçeleriyle sıralar (Telegram'da da okunur kalsın diye kısa). */
export function rejectionSummary(report: CheckReport, max = 5): string {
  const errors = report.findings.filter((f) => f.status === 'hata');
  const blocking = errors.filter((f) => f.severity === 'engelleyici');
  const shown = [...blocking, ...errors.filter((f) => f.severity !== 'engelleyici')].slice(0, max);
  const lines = shown.map((f) => `• ${f.title}${f.message ? `: ${f.message}` : ''}`);
  if (errors.length > shown.length) lines.push(`… ve ${errors.length - shown.length} madde daha`);
  return [
    `Ön kontrol ${blocking.length} engelleyici sorun buldu:`,
    ...lines,
    '',
    'Düzeltip yeniden gönderebilir ya da bulgulara katılmıyorsanız gerekçe yazarak komisyona iletebilirsiniz.',
  ].join('\n');
}

export interface CheckQueueDeps {
  sql: Sql;
  llm: LlmProvider;
  checklist: Checklist;
  now: () => Date;
  /** Bir işin toplam süre sınırı (ms). */
  timeoutMs: number;
  /** Aynı anda çalışan en çok iş. */
  concurrency: number;
  log?: { warn(obj: unknown, msg?: string): void; info(obj: unknown, msg?: string): void };
}

interface Job {
  id: string;
  studentId: string;
  startedAt: Date;
  attempts: number;
}

class TimeoutError extends Error {}

/**
 * Başvuru ön kontrolü kuyruğu. İşler `applications` tablosunda durur (status = 'on_kontrolde'); ayrı bir kuyruk
 * kütüphanesi (pg-boss) gerekmez. Sunucu yeniden başlarsa `start()` yarım kalan işleri yeniden alır.
 *
 * Sonuç: 'komisyon_bekliyor' (geçti), 'ai_geri_cevirdi' (engelleyici hata) ya da 'on_kontrol_hatasi'
 * (beklenmeyen hata / zaman aşımı; öğrenci yeniden gönderebilir). Her sonuçta öğrenciye sistem içi ve Telegram
 * bildirimi gider. AI hiçbir zaman başvuruyu kabul etmez; 'geçti' yalnızca komisyona iletildi demektir.
 */
export class CheckQueue {
  private running = 0;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private idleWaiters: (() => void)[] = [];
  /** Şu an işlenen işler; kapanışta kuyruğa geri bırakılır. */
  private readonly active = new Map<string, Job>();
  /** Bir iş bu süreden uzun 'başladı' görünüyorsa sahibi ölmüştür (sunucu yeniden başladı), yeniden alınır. */
  private readonly staleMs: number;

  constructor(private readonly deps: CheckQueueDeps) {
    this.staleMs = deps.timeoutMs + 120_000;
  }

  /** Yarım kalan işleri alır ve dakikada bir kuyruğu yoklar (yalnız sunucuda; testlerde kick yeterli). */
  start(): void {
    this.timer = setInterval(() => this.kick(), 60_000);
    this.kick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    // Yeni sunucu yarım işi hemen alabilsin: bırakılmazsa öğrenci zaman aşımı süresi (30 dk) kadar bekler.
    // Bu işçinin geç sonucu yazılmaz, çünkü check_started_at artık değişmiştir.
    for (const job of this.active.values()) {
      await this.deps.sql`
        UPDATE applications SET check_started_at = NULL, check_attempts = greatest(check_attempts - 1, 0)
        WHERE id = ${job.id} AND status = 'on_kontrolde' AND check_started_at = ${job.startedAt}`;
    }
  }

  /** Kuyruktaki işleri işletir; boş yer kadar işçi açar. */
  kick(): void {
    if (this.stopped) return;
    while (this.running < this.deps.concurrency) {
      this.running++;
      void this.work().finally(() => {
        this.running--;
        if (this.running === 0) for (const w of this.idleWaiters.splice(0)) w();
      });
    }
  }

  /** Çalışan iş kalmayınca çözülür (testler ve kapanış için). */
  idle(): Promise<void> {
    if (this.running === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private async work(): Promise<void> {
    while (!this.stopped) {
      let job: Job | undefined;
      try {
        job = await this.claim();
      } catch (err) {
        this.deps.log?.warn({ err }, 'Ön kontrol kuyruğu okunamadı');
        return;
      }
      if (!job) return;
      this.active.set(job.id, job);
      try {
        await this.process(job);
      } finally {
        this.active.delete(job.id);
      }
    }
  }

  private async claim(): Promise<Job | undefined> {
    const { sql } = this.deps;
    const [job] = await sql<Job[]>`
      UPDATE applications SET check_started_at = date_trunc('milliseconds', now()), check_attempts = check_attempts + 1
      WHERE id = (
        SELECT id FROM applications
        WHERE status = 'on_kontrolde'
          AND (check_started_at IS NULL OR check_started_at < now() - ${this.staleMs} * interval '1 millisecond')
        ORDER BY check_requested_at NULLS FIRST
        LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, student_id AS "studentId", check_started_at AS "startedAt", check_attempts AS attempts`;
    return job;
  }

  private async process(job: Job): Promise<void> {
    if (job.attempts > MAX_ATTEMPTS) {
      await this.fail(job, `Ön kontrol ${MAX_ATTEMPTS} denemede tamamlanamadı.`);
      return;
    }
    let report: CheckReport;
    try {
      report = await this.withTimeout(this.check(job));
    } catch (err) {
      this.deps.log?.warn({ err, applicationId: job.id }, 'Ön kontrol işi başarısız');
      await this.fail(
        job,
        err instanceof TimeoutError
          ? `Ön kontrol ${Math.round(this.deps.timeoutMs / 60_000)} dakikada tamamlanamadı (zaman aşımı).`
          : 'Ön kontrol sırasında beklenmeyen bir hata oluştu.',
      );
      return;
    }
    await this.finish(job, report);
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    let t: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new TimeoutError()), this.deps.timeoutMs);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(t));
  }

  private async check(job: Job): Promise<CheckReport> {
    const { sql } = this.deps;
    const [row] = await sql<{ form: unknown; fullName: string; studentNo: string | null; department: string }[]>`
      SELECT a.form, u.full_name AS "fullName", u.student_no AS "studentNo", u.department
      FROM applications a JOIN users u ON u.id = a.student_id WHERE a.id = ${job.id}`;
    if (!row) throw new Error('Başvuru bulunamadı');
    const documents = await sql<{ kind: DocumentKind; mimeType: string; path: string; uploadedAt: string }[]>`
      SELECT kind, mime_type AS "mimeType", storage_path AS path,
             to_char(uploaded_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD"T"HH24:MI:SS') AS "uploadedAt"
      FROM application_documents WHERE application_id = ${job.id} AND kind <> 'ek1_imzali'`;
    const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays ORDER BY date`;
    const calendar = await sql<CalendarEvent[]>`
      SELECT academic_year AS "academicYear", kind, title, start_date AS start, end_date AS "end" FROM academic_calendar_events WHERE approved`;
    const approved = await sql<{ no: string }[]>`
      SELECT form->>'internshipNo' AS no FROM applications
      WHERE student_id = ${job.studentId} AND status = 'komisyon_onayladi' AND id <> ${job.id}`;

    return runCheck({
      checklist: this.deps.checklist,
      provider: this.deps.llm,
      ctx: {
        form: applicationFormSchema.parse(row.form),
        user: { fullName: row.fullName, studentNo: row.studentNo, department: row.department },
        documents: [...documents],
        holidays: [...holidays],
        calendar: [...calendar],
        approvedInternshipNos: approved.map((a) => a.no),
        today: toIso(this.deps.now()),
      },
      inspect: (doc) => inspectAndRecord(sql, job.id, doc),
      log: (msg, err) => this.deps.log?.warn({ err, applicationId: job.id }, msg),
    });
  }

  /**
   * Sonucu yazar. Yalnız iş hâlâ bu işçinindir (durum ve başlama zamanı değişmemiş) ise yazar; zaman aşımına
   * uğrayıp başka işçiye geçmiş bir işin geç gelen sonucu yok sayılır.
   */
  private async finish(job: Job, report: CheckReport): Promise<void> {
    const { sql } = this.deps;
    const status: ApplicationStatus = report.verdict === 'gecti' ? 'komisyon_bekliyor' : 'ai_geri_cevirdi';
    const owned = await sql.begin(async (tx) => {
      const rows = await tx`
        UPDATE applications SET status = ${status}, insist_reason = NULL, updated_at = now(),
          check_started_at = NULL, check_error = NULL,
          submitted_at = CASE WHEN ${status} = 'komisyon_bekliyor' THEN now() ELSE submitted_at END
        WHERE id = ${job.id} AND status = 'on_kontrolde' AND check_started_at = ${job.startedAt}
        RETURNING id`;
      if (rows.length === 0) return false;
      await tx`INSERT INTO check_runs (application_id, verdict, report, model) VALUES (${job.id}, ${report.verdict}, ${tx.json(report as never)}, ${report.model ?? null})`;
      await tx`
        INSERT INTO application_events (application_id, actor_id, type)
        VALUES (${job.id}, NULL, ${report.verdict === 'gecti' ? 'on_kontrol_gecti' : 'on_kontrol_geri_cevirdi'})`;
      return true;
    });
    if (!owned) return;
    const link = `/basvurular/${job.id}`;
    if (status === 'komisyon_bekliyor') {
      const [u] = await sql<{ fullName: string }[]>`SELECT full_name AS "fullName" FROM users WHERE id = ${job.studentId}`;
      await notify(sql, job.studentId, 'Başvurunuz ön kontrolden geçti', 'Başvurunuz komisyon onayına gönderildi. Karar verilince bildirim alacaksınız.', link);
      await notifyRole(sql, 'komisyon', 'Yeni staj başvurusu', `${u?.fullName ?? 'Bir öğrenci'} başvurusu ön kontrolden geçti.`, link);
    } else {
      await notify(sql, job.studentId, 'Başvurunuz ön kontrolde geri çevrildi', rejectionSummary(report), link);
    }
  }

  private async fail(job: Job, reason: string): Promise<void> {
    const { sql } = this.deps;
    try {
      const rows = await sql`
        UPDATE applications SET status = 'on_kontrol_hatasi', check_started_at = NULL, check_error = ${reason}, updated_at = now()
        WHERE id = ${job.id} AND status = 'on_kontrolde' AND check_started_at = ${job.startedAt}
        RETURNING id`;
      if (rows.length === 0) return;
      await sql`INSERT INTO application_events (application_id, actor_id, type, note) VALUES (${job.id}, NULL, 'on_kontrol_hatasi', ${reason})`;
      await notify(
        sql,
        job.studentId,
        'Ön kontrol tamamlanamadı',
        `${reason} Başvurunuz kaydedildi; başvuru sayfasından yeniden ön kontrole gönderebilirsiniz.`,
        `/basvurular/${job.id}`,
      );
    } catch (err) {
      this.deps.log?.warn({ err, applicationId: job.id }, 'Ön kontrol hatası kaydedilemedi');
    }
  }
}
