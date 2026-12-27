import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
  type ApplicationForm,
  type ApplicationStatus,
  CLOSING_STATE_LABELS,
  closingState,
  EVALUATION_FORM_CHANNEL_LABELS,
  EVALUATION_FORM_CHANNELS,
  isValidIso,
  isValidMonthDay,
  OPTIONAL_RULES,
  LOGBOOK_STATUS_LABELS,
  type LogbookReport,
  type LogbookStatus,
  toIso,
  trDate,
} from '@baun-staj/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser, type SessionUser } from '../auth.js';
import { ALLOWED_MIME, sniffMime } from '../lib/documents.js';
import { HttpError, notFound } from '../lib/http.js';
import { fileExists, LOST_FILE, storedFileStream, storeFile } from '../lib/files.js';
import { csvCell } from '../lib/csv.js';
import { notify } from '../lib/notify.js';
import { AttemptLimiter } from '../lib/rate-limit.js';
import { readUpload } from '../lib/upload.js';
import { effectiveDeadline, enabledOptionalRules, logbookDeadlineSetting } from '../logbook/evaluation.js';

interface AppRow {
  id: string;
  extendedTo: string | null;
  extensionNote: string | null;
  studentId: string;
  status: ApplicationStatus;
  form: ApplicationForm;
  studentName: string;
  studentNo: string | null;
}

interface LogbookRow {
  id: string;
  status: LogbookStatus;
  originalName: string;
  sizeBytes: number;
  pageCount: number | null;
  storagePath: string;
  version: number;
  uploadedAt: string;
  acceptedDays: number | null;
  decisionNote: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  /** AI incelemesi kuyrukta ya da sürüyor. */
  reviewPending: boolean;
  reviewError: string | null;
}

const idParam = z.object({ id: z.string().uuid() });
const STAFF = ['komisyon', 'staj_burosu', 'danisman'] as const;
/** Öğrencinin defteri değiştirebildiği durumlar (komisyon karar vermeden ya da düzeltme istediğinde). */
const STUDENT_REPLACEABLE: LogbookStatus[] = ['komisyon_bekliyor', 'duzeltme_istendi'];

const decisionSchema = z
  .object({
    decision: z.enum(['kabul', 'duzeltme', 'ret']),
    acceptedDays: z.number().int().min(0).max(60).optional(),
    note: z.string().trim().max(2000).optional(),
    /** Komisyonun ekranda gördüğü defter sürümü; öğrenci bu arada yenisini yüklediyse karar geçmez. */
    version: z.number().int().min(1).optional(),
  })
  .refine((b) => b.decision === 'kabul' || (b.note && b.note.length >= 5), { message: 'Ret ve düzeltme için açıklama yazın', path: ['note'] });

const evaluationQuery = z.object({
  receivedVia: z.enum(EVALUATION_FORM_CHANNELS).default('kapali_zarf'),
  receivedOn: z.string().refine(isValidIso, 'Tarih YYYY-AA-GG olmalı'),
  employerResult: z.enum(['olumlu', 'olumsuz']).optional(),
  note: z.string().trim().max(1000).optional(),
  /** Komisyon zarfı açarken: kapalı ve mühürlü teslim alındı mı. */
  sealed: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});

const archiveQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  q: z.string().trim().max(100).optional(),
  state: z.string().optional(),
});

/** Fişin içeriğini (işyeri görüşü, not, AI raporu) dosyayı açabilenler görür: komisyon ve staj bürosu. */
const seesEvaluation = (user: SessionUser) => user.role === 'komisyon' || user.role === 'staj_burosu';

function visibleEvaluation(user: SessionUser, ev: Record<string, unknown>) {
  if (user.role === 'ogrenci') return { receivedOn: ev.receivedOn };
  return seesEvaluation(user) ? ev : { receivedOn: ev.receivedOn, receivedVia: ev.receivedVia };
}

function decisionText(d: 'kabul' | 'duzeltme' | 'ret', declared: number, accepted: number | undefined, note?: string): string {
  const base =
    d === 'kabul'
      ? accepted === declared
        ? `Staj defteriniz komisyon tarafından kabul edildi. Kabul edilen gün: ${accepted}.`
        : `Staj defteriniz komisyon tarafından kabul edildi; beyan ettiğiniz ${declared} günün ${accepted} günü sayıldı.`
      : d === 'duzeltme'
        ? 'Komisyon staj defterinizde düzeltme istedi. Düzeltilmiş defteri yeniden yükleyin.'
        : 'Staj defteriniz komisyon tarafından reddedildi.';
  return note ? `${base}\n\nKomisyon notu: ${note}` : base;
}

export async function logbookRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const dailyUploads = new AttemptLimiter(cfg.STUDENT_DAILY_CHECKS, 24 * 60 * 60_000, 'Bugünkü defter yükleme hakkınız doldu.');
  const today = () => toIso(deps.now());

  async function loadApp(id: string, user: SessionUser): Promise<AppRow> {
    const [row] = await sql<AppRow[]>`
      SELECT a.id, a.student_id AS "studentId", a.status, a.form, u.full_name AS "studentName", u.student_no AS "studentNo",
             a.logbook_deadline_extended_to AS "extendedTo", a.logbook_extension_note AS "extensionNote"
      FROM applications a JOIN users u ON u.id = a.student_id WHERE a.id = ${id}`;
    if (!row || (user.role === 'ogrenci' && row.studentId !== user.id)) throw notFound('Başvuru');
    return row;
  }

  async function loadLogbook(applicationId: string): Promise<LogbookRow | undefined> {
    const [row] = await sql<LogbookRow[]>`
      SELECT l.id, l.status, l.original_name AS "originalName", l.size_bytes AS "sizeBytes", l.page_count AS "pageCount",
             l.storage_path AS "storagePath", l.version, l.uploaded_at AS "uploadedAt", l.accepted_days AS "acceptedDays",
             l.decision_note AS "decisionNote", l.decided_at AS "decidedAt", u.full_name AS "decidedByName",
             l.review_requested_at IS NOT NULL AS "reviewPending", l.review_error AS "reviewError"
      FROM logbooks l LEFT JOIN users u ON u.id = l.decided_by WHERE l.application_id = ${applicationId}`;
    return row;
  }

  /** Yüklü sürümün son raporu; yeni sürüm incelenirken eski sürümün raporu gösterilmez. */
  async function latestReview(logbookId: string, version: number): Promise<LogbookReport | null> {
    const [r] = await sql<{ report: LogbookReport }[]>`
      SELECT report FROM logbook_reviews WHERE logbook_id = ${logbookId} AND version = ${version} ORDER BY created_at DESC LIMIT 1`;
    return r?.report ?? null;
  }

  async function event(applicationId: string, actorId: string, type: string, note?: string) {
    await sql`INSERT INTO application_events (application_id, actor_id, type, note) VALUES (${applicationId}, ${actorId}, ${type}, ${note ?? null})`;
  }

  async function sendFile(reply: FastifyReply, file: string, mime: string, name: string) {
    const stream = await storedFileStream(file);
    reply.header('content-type', mime);
    reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
    reply.header('cache-control', 'private, no-store');
    return reply.send(stream);
  }

  // Staj sonrası durum: defter, son AI raporu, sicil fişi (öğrenci yalnız ulaştığını görür)
  app.get('/api/applications/:id/logbook', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const a = await loadApp(id, user);
    const lb = await loadLogbook(id);
    const review = lb ? await latestReview(lb.id, lb.version) : null;
    const [ev] = await sql`
      SELECT e.received_via AS "receivedVia", e.received_on AS "receivedOn", e.employer_result AS "employerResult", e.note,
             e.ai_report AS "aiReport", e.review_requested_at IS NOT NULL AS "reviewPending", e.review_error AS "reviewError",
             e.envelope_sealed AS "envelopeSealed",
             e.original_name AS "originalName", e.size_bytes AS "sizeBytes", e.uploaded_at AS "uploadedAt", u.full_name AS "uploadedByName"
      FROM evaluation_forms e JOIN users u ON u.id = e.uploaded_by WHERE e.application_id = ${id}`;
    const isStudent = user.role === 'ogrenci';
    const t = today();
    const mmdd = await logbookDeadlineSetting(sql);
    const deadline = effectiveDeadline(a.form.endDate, mmdd, a.extendedTo);
    // Süre geçtiyse ilk yükleme kapanır; komisyonun istediği düzeltme yine yüklenebilir.
    const inTime = t <= deadline || lb?.status === 'duzeltme_istendi';
    const { storagePath: _p, ...logbook } = lb ?? ({} as LogbookRow);
    return {
      applicable: a.status === 'komisyon_onayladi',
      uploadOpensOn: a.form.endDate,
      deadline,
      canUpload:
        isStudent && a.status === 'komisyon_onayladi' && t >= a.form.endDate && inTime && (!lb || STUDENT_REPLACEABLE.includes(lb.status)),
      extension: a.extendedTo ? { until: a.extendedTo, note: a.extensionNote } : null,
      state: ((st) => (st === 'defter_suresi_gecti' && t <= deadline ? 'defter_bekleniyor' : st))(
        closingState(a.form.endDate, t, lb?.status ?? null, !!ev, mmdd, a.form.startDate),
      ),
      logbook: lb ? logbook : null,
      // Başka öğrencilere ait bağlantılar öğrenciye gösterilmez
      review: review && isStudent
        ? { ...review, analysis: { ...review.analysis, warnings: review.analysis.warnings.map(({ related: _r, ...w }) => w) } }
        : review,
      evaluationForm: ev ? visibleEvaluation(user, ev) : null,
    };
  });

  app.post('/api/applications/:id/logbook', async (req, reply) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const a = await loadApp(id, user);
    if (a.status !== 'komisyon_onayladi') throw new HttpError(409, 'Staj defteri yalnızca komisyonun onayladığı staj için yüklenir');
    if (today() < a.form.endDate) throw new HttpError(409, `Staj defteri staj bitince yüklenir (bitiş: ${trDate(a.form.endDate)})`);
    const old = await loadLogbook(id);
    if (old && !STUDENT_REPLACEABLE.includes(old.status)) throw new HttpError(409, `Defter ${LOGBOOK_STATUS_LABELS[old.status].toLowerCase()}; değiştirilemez`);
    const deadline = effectiveDeadline(a.form.endDate, await logbookDeadlineSetting(sql), a.extendedTo);
    if (today() > deadline && old?.status !== 'duzeltme_istendi') {
      throw new HttpError(409, `Staj defteri son teslim tarihi ${trDate(deadline)} geçti; bu dönem için defter kabul edilmiyor. Staj komisyonuyla görüşün.`);
    }

    const { buf, filename } = await readUpload(req, cfg.LOGBOOK_MAX_MB);
    if (sniffMime(buf) !== 'application/pdf') throw new HttpError(415, 'Staj defteri PDF olmalı');
    dailyUploads.take(user.id);

    const storagePath = path.resolve(cfg.STORAGE_DIR, 'logbooks', id, `defter-${randomUUID()}.pdf`);
    const originalName = path.basename(filename || 'staj-defteri.pdf').slice(0, 200);

    // İnceleme arka planda (dakikalar sürebilir): satır kuyruğa girer, sonuç bildirimle gelir (logbook/queue.ts)
    // Öğrenci yüklerken komisyon karar verdiyse karar ezilmez
    const saved = await storeFile(storagePath, buf, async () => {
      const [row] = await sql<{ version: number }[]>`
      INSERT INTO logbooks (application_id, original_name, size_bytes, storage_path, version, review_requested_at, review_notify)
      VALUES (${id}, ${originalName}, ${buf.length}, ${storagePath}, 1, now(), true)
      ON CONFLICT (application_id) DO UPDATE SET status = 'komisyon_bekliyor', original_name = EXCLUDED.original_name,
        size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path, version = logbooks.version + 1,
        page_count = NULL, uploaded_at = now(), accepted_days = NULL, decision_note = NULL, decided_by = NULL, decided_at = NULL,
        review_requested_at = now(), review_started_at = NULL, review_attempts = 0, review_error = NULL, review_notify = true
      WHERE logbooks.status IN ${sql(STUDENT_REPLACEABLE)}
      RETURNING version`;
      if (!row) throw new HttpError(409, 'Komisyon defteriniz için az önce karar verdi; sayfayı yenileyin');
      return row;
    });
    if (old) await rm(old.storagePath, { force: true });
    await event(id, user.id, 'defter_yuklendi', saved.version > 1 ? `${saved.version}. sürüm` : undefined);

    app.reviews.kick();
    reply.code(201);
    return { status: 'komisyon_bekliyor', version: saved.version, reviewPending: true };
  });

  // Mazeret: komisyon tek öğrenciye defter süresi uzatır
  app.post('/api/applications/:id/logbook/extension', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        until: z.string().refine(isValidIso, 'Tarih YYYY-AA-GG olmalı').nullable(),
        note: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);
    const a = await loadApp(id, user);
    if (body.until) {
      if (body.until < today()) throw new HttpError(400, 'Uzatma tarihi bugünden önce olamaz');
      if (!body.note || body.note.length < 5) throw new HttpError(400, 'Uzatmanın nedenini (mazereti) yazın');
    }
    await sql`UPDATE applications SET logbook_deadline_extended_to = ${body.until}, logbook_extension_note = ${body.until ? body.note! : null}
              WHERE id = ${id}`;
    await event(id, user.id, body.until ? 'defter_suresi_uzatildi' : 'defter_uzatmasi_kaldirildi', body.until ? `${trDate(body.until)} · ${body.note}` : undefined);
    if (body.until) {
      await notify(sql, a.studentId, 'Defter teslim süreniz uzatıldı', `Staj komisyonu defter son teslim tarihinizi ${trDate(body.until)} olarak uzattı.\n\nNot: ${body.note}`, `/basvurular/${id}`);
    }
    return { until: body.until };
  });

  app.get('/api/applications/:id/logbook/file', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const lb = await loadLogbook(id);
    if (!lb) throw notFound('Staj defteri');
    return sendFile(reply, lb.storagePath, 'application/pdf', lb.originalName);
  });

  app.post('/api/applications/:id/logbook/review', async (req, reply) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const lb = await loadLogbook(id);
    if (!lb) throw notFound('Staj defteri');
    // Dosyası kaybolmuş defteri incelemek boş bir raporu öncekinin üzerine yazar (canlı, 2026-12-21).
    if (!(await fileExists(lb.storagePath))) throw new HttpError(404, LOST_FILE('Staj defteri'));
    // Zaten kuyruktaysa ya da sürüyorsa yeniden başlatılmaz
    await sql`
      UPDATE logbooks SET review_requested_at = now(), review_started_at = NULL, review_attempts = 0, review_error = NULL
      WHERE id = ${lb.id} AND review_requested_at IS NULL`;
    app.reviews.kick();
    reply.code(202);
    return { reviewPending: true };
  });

  app.post('/api/applications/:id/logbook/decision', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    const body = decisionSchema.parse(req.body);
    const a = await loadApp(id, user);
    const lb = await loadLogbook(id);
    if (!lb) throw notFound('Staj defteri');
    if (lb.status === 'duzeltme_istendi') throw new HttpError(409, 'Öğrencinin düzeltilmiş defteri bekleniyor');
    const declared = a.form.declaredDays;
    let accepted: number | undefined;
    if (body.decision === 'kabul') {
      accepted = body.acceptedDays ?? declared;
      if (accepted > declared) throw new HttpError(400, `Kabul edilen gün beyan edilen ${declared} günden fazla olamaz`);
      if (accepted < declared && !(body.note && body.note.length >= 5)) throw new HttpError(400, 'Eksik gün sayıldıysa nedenini açıklamaya yazın');
    }
    const status: LogbookStatus = body.decision === 'kabul' ? 'kabul' : body.decision === 'ret' ? 'ret' : 'duzeltme_istendi';
    const decided = await sql`
      UPDATE logbooks SET status = ${status}, accepted_days = ${accepted ?? null}, decision_note = ${body.note ?? null},
        decided_by = ${user.id}, decided_at = now()
      WHERE id = ${lb.id} AND version = ${body.version ?? lb.version} AND status = ${lb.status} RETURNING id`;
    if (!decided.length) throw new HttpError(409, 'Defter siz incelerken değişti; sayfayı yenileyip yeniden karar verin');
    await event(id, user.id, `defter_${body.decision}`, [accepted !== undefined ? `${accepted} gün` : '', body.note ?? ''].filter(Boolean).join(' · ') || undefined);
    await notify(sql, a.studentId, `Staj defteri: ${LOGBOOK_STATUS_LABELS[status]}`, decisionText(body.decision, declared, accepted, body.note), `/basvurular/${id}`);
    return { status, acceptedDays: accepted ?? null };
  });

  // Defter kuyruğu (komisyon)
  app.get('/api/logbooks', async (req) => {
    const user = requireUser(req, 'komisyon', 'danisman');
    const { status } = z.object({ status: z.enum(['komisyon_bekliyor', 'duzeltme_istendi', 'kabul', 'ret', 'yuklenmedi']).optional() }).parse(req.query);
    if (status === 'yuklenmedi') {
      const mmdd = await logbookDeadlineSetting(sql);
      const t = today();
      const rows = await sql<{ form: ApplicationForm; extendedTo: string | null }[]>`
        SELECT a.id AS "applicationId", a.form, a.logbook_deadline_extended_to AS "extendedTo", u.full_name AS "studentName", u.student_no AS "studentNo", NULL AS status
        FROM applications a JOIN users u ON u.id = a.student_id
        WHERE a.status = 'komisyon_onayladi' AND a.end_date <= ${today()}
          AND NOT EXISTS (SELECT 1 FROM logbooks l WHERE l.application_id = a.id)
        ORDER BY a.end_date`;
      return rows.map((r) => {
        const deadline = effectiveDeadline(r.form.endDate, mmdd, r.extendedTo);
        return { ...r, deadline, overdue: t > deadline };
      });
    }
    const list = await sql`
      SELECT a.id AS "applicationId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo",
             l.status, l.version, l.uploaded_at AS "uploadedAt", l.accepted_days AS "acceptedDays", l.page_count AS "pageCount",
             l.review_requested_at IS NOT NULL AS "reviewPending", r.report IS NOT NULL AS "reviewed",
             (SELECT count(*)::int FROM jsonb_array_elements(r.report->'analysis'->'warnings') w WHERE w->>'severity' = 'uyari') AS "warningCount",
             (r.report->'ai') IS NOT NULL AND (r.report->'ai') <> 'null'::jsonb AS "hasAi",
             EXISTS (SELECT 1 FROM evaluation_forms e WHERE e.application_id = a.id) AS "hasEvaluation",
             (SELECT count(*)::int FROM evaluation_forms e, jsonb_array_elements(coalesce(e.ai_report->'warnings', '[]'::jsonb)) w
               WHERE e.application_id = a.id AND w->>'severity' = 'uyari')
             + (SELECT coalesce(sum(jsonb_array_length(coalesce(e.ai_report->'concerns', '[]'::jsonb))), 0)::int FROM evaluation_forms e WHERE e.application_id = a.id)
               AS "evaluationIssues"
      FROM logbooks l
      JOIN applications a ON a.id = l.application_id
      JOIN users u ON u.id = a.student_id
      LEFT JOIN LATERAL (SELECT report FROM logbook_reviews WHERE logbook_id = l.id AND version = l.version ORDER BY created_at DESC LIMIT 1) r ON true
      ${status ? sql`WHERE l.status = ${status}` : sql``}
      ORDER BY l.uploaded_at`;
    return seesEvaluation(user) ? list : list.map((r) => ({ ...r, evaluationIssues: 0 }));
  });

  // Sicil fişi: işyerinden gelen formu komisyon ya da staj bürosu tarayıp yükler
  app.post('/api/applications/:id/evaluation-form', async (req, reply) => {
    // Öğrenci kapalı zarfı komisyona verir; komisyon zarfı açar, tarar ve yükler.
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    const q = evaluationQuery.parse(req.query);
    if (q.receivedOn > today()) throw new HttpError(400, 'Teslim tarihi bugünden sonra olamaz');
    const a = await loadApp(id, user);
    if (a.status !== 'komisyon_onayladi') throw new HttpError(409, 'Sicil fişi yalnızca onaylı staj için arşivlenir');
    const { buf, filename } = await readUpload(req, cfg.LOGBOOK_MAX_MB);
    const mime = sniffMime(buf);
    if (!mime || ALLOWED_MIME[mime] === 'xlsx') throw new HttpError(415, 'Sicil fişi PDF, PNG ya da JPEG olmalı');

    const storagePath = path.resolve(cfg.STORAGE_DIR, 'evaluation-forms', id, `sicil-${randomUUID()}.${ALLOWED_MIME[mime]}`);
    const originalName = path.basename(filename || `sicil-fisi.${ALLOWED_MIME[mime]}`).slice(0, 200);
    const [old] = await sql<{ storagePath: string }[]>`SELECT storage_path AS "storagePath" FROM evaluation_forms WHERE application_id = ${id}`;
    await storeFile(storagePath, buf, () => sql`
      INSERT INTO evaluation_forms (application_id, received_via, received_on, employer_result, note, original_name, mime_type, size_bytes, storage_path, uploaded_by, envelope_sealed, review_requested_at)
      VALUES (${id}, ${q.receivedVia}, ${q.receivedOn}, ${q.employerResult ?? null}, ${q.note ?? null}, ${originalName}, ${mime}, ${buf.length}, ${storagePath}, ${user.id}, ${q.sealed ?? null}, now())
      ON CONFLICT (application_id) DO UPDATE SET received_via = EXCLUDED.received_via, received_on = EXCLUDED.received_on,
        envelope_sealed = EXCLUDED.envelope_sealed,
        employer_result = EXCLUDED.employer_result, note = EXCLUDED.note, original_name = EXCLUDED.original_name,
        mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path,
        uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now(), ai_report = NULL, ai_reviewed_at = NULL,
        review_requested_at = now(), review_started_at = NULL, review_attempts = 0, review_error = NULL`);
    if (old) await rm(old.storagePath, { force: true });
    await event(
      id,
      user.id,
      'sicil_fisi_alindi',
      [EVALUATION_FORM_CHANNEL_LABELS[q.receivedVia], q.sealed === true ? 'zarf kapalı ve mühürlü' : q.sealed === false ? 'zarf kapalı/mühürlü DEĞİL' : ''].filter(Boolean).join(' · '),
    );
    app.reviews.kick();
    if (!old) {
      await notify(
        sql,
        a.studentId,
        'Sicil fişiniz ulaştı',
        `${a.form.companyName} işyerinin doldurduğu staj sicil fişiniz ${trDate(q.receivedOn)} tarihinde komisyona teslim edildi ve arşivlendi.`,
        `/basvurular/${id}`,
      );
    }
    reply.code(201);
    return { ok: true, reviewPending: true };
  });

  app.post('/api/applications/:id/evaluation-form/review', async (req, reply) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const [ev] = await sql<{ storagePath: string | null }[]>`SELECT storage_path AS "storagePath" FROM evaluation_forms WHERE application_id = ${id}`;
    if (!ev) throw notFound('Sicil fişi');
    if (ev.storagePath && !(await fileExists(ev.storagePath))) throw new HttpError(404, LOST_FILE('Sicil fişi'));
    await sql`
      UPDATE evaluation_forms SET review_requested_at = now(), review_started_at = NULL, review_attempts = 0, review_error = NULL
      WHERE application_id = ${id} AND review_requested_at IS NULL`;
    app.reviews.kick();
    reply.code(202);
    return { reviewPending: true };
  });

  // Ayarlar: defter son teslim günü ve ek kurallar (komisyon)
  app.get('/api/logbook-settings', async (req) => {
    requireUser(req, ...STAFF);
    return {
      deadline: await logbookDeadlineSetting(sql),
      rules: Object.entries(OPTIONAL_RULES).map(([id, label]) => ({ id, label })),
      enabledRules: [...(await enabledOptionalRules(sql))],
    };
  });

  app.put('/api/logbook-settings', async (req) => {
    requireUser(req, 'komisyon');
    const body = z
      .object({
        deadline: z.string().refine(isValidMonthDay, 'Son teslim günü AA-GG olmalı (ör. 10-31)').optional(),
        enabledRules: z.array(z.enum(Object.keys(OPTIONAL_RULES) as [keyof typeof OPTIONAL_RULES])).optional(),
      })
      .parse(req.body);
    if (body.deadline) {
      await sql`INSERT INTO settings (key, value) VALUES ('defter_son_teslim', ${sql.json(body.deadline)})
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    }
    if (body.enabledRules) {
      await sql`INSERT INTO settings (key, value) VALUES ('ek_kurallar', ${sql.json(body.enabledRules)})
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    }
    return { deadline: await logbookDeadlineSetting(sql), enabledRules: [...(await enabledOptionalRules(sql))] };
  });

  app.get('/api/applications/:id/evaluation-form/file', async (req, reply) => {
    const user = requireUser(req, 'komisyon', 'staj_burosu');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const [ev] = await sql<{ storagePath: string; mimeType: string; originalName: string }[]>`
      SELECT storage_path AS "storagePath", mime_type AS "mimeType", original_name AS "originalName" FROM evaluation_forms WHERE application_id = ${id}`;
    if (!ev) throw notFound('Sicil fişi');
    return sendFile(reply, ev.storagePath, ev.mimeType, ev.originalName);
  });

  app.delete('/api/applications/:id/evaluation-form', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const [ev] = await sql<{ storagePath: string }[]>`DELETE FROM evaluation_forms WHERE application_id = ${id} RETURNING storage_path AS "storagePath"`;
    if (!ev) throw notFound('Sicil fişi');
    await rm(ev.storagePath, { force: true });
    await event(id, user.id, 'sicil_fisi_silindi');
    return { ok: true };
  });

  // Arşiv: onaylı stajların kapanış durumu (defter + sicil fişi)
  async function archiveRows(user: SessionUser, query: unknown) {
    const q = archiveQuery.parse(query);
    const like = q.q ? `%${q.q.replace(/[%_\\]/g, '\\$&')}%` : null;
    const rows = await sql<
      {
        applicationId: string;
        form: ApplicationForm;
        studentName: string;
        studentNo: string;
        endDate: string;
        logbookStatus: LogbookStatus | null;
        acceptedDays: number | null;
        logbookDecidedAt: string | null;
        evaluationReceivedOn: string | null;
        evaluationVia: string | null;
        employerResult: string | null;
        extendedTo: string | null;
      }[]
    >`
      SELECT a.id AS "applicationId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo", a.end_date AS "endDate",
             l.status AS "logbookStatus", l.accepted_days AS "acceptedDays", l.decided_at AS "logbookDecidedAt",
             e.received_on AS "evaluationReceivedOn", e.received_via AS "evaluationVia", e.employer_result AS "employerResult",
             a.logbook_deadline_extended_to AS "extendedTo"
      FROM applications a
      JOIN users u ON u.id = a.student_id
      LEFT JOIN logbooks l ON l.application_id = a.id
      LEFT JOIN evaluation_forms e ON e.application_id = a.id
      WHERE a.status = 'komisyon_onayladi'
        ${q.year ? sql`AND extract(year FROM a.start_date) = ${q.year}` : sql``}
        ${like ? sql`AND (u.full_name ILIKE ${like} OR u.student_no ILIKE ${like} OR a.form->>'companyName' ILIKE ${like})` : sql``}
      ORDER BY a.start_date DESC, u.full_name`;
    const t = today();
    const mmdd = await logbookDeadlineSetting(sql);
    const out = rows.map((r) => {
      const deadline = effectiveDeadline(r.endDate, mmdd, r.extendedTo);
      let state = closingState(r.endDate, t, r.logbookStatus, !!r.evaluationReceivedOn, mmdd, r.form.startDate);
      if (state === 'defter_suresi_gecti' && t <= deadline) state = 'defter_bekleniyor';
      return { ...r, employerResult: seesEvaluation(user) ? r.employerResult : null, deadline, state };
    });
    return q.state ? out.filter((r) => r.state === q.state) : out;
  }

  app.get('/api/archive', async (req) => {
    const rows = await archiveRows(requireUser(req, ...STAFF), req.query);
    const [years] = await sql<{ years: number[] }[]>`
      SELECT coalesce(array_agg(DISTINCT extract(year FROM start_date)::int ORDER BY extract(year FROM start_date)::int DESC), '{}') AS years
      FROM applications WHERE status = 'komisyon_onayladi'`;
    return { rows, years: years?.years ?? [] };
  });

  app.get('/api/archive.csv', async (req, reply) => {
    const rows = await archiveRows(requireUser(req, ...STAFF), req.query);
    const head = ['Öğrenci No', 'Ad Soyad', 'Staj', 'Tür', 'İşyeri', 'Başlangıç', 'Bitiş', 'Beyan edilen gün', 'Kabul edilen gün', 'Defter', 'Sicil fişi', 'İşyeri değerlendirmesi', 'Durum'];
    const lines = rows.map((r) =>
      [
        r.studentNo,
        r.studentName,
        `Staj-${r.form.internshipNo}`,
        r.form.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi',
        r.form.companyName,
        trDate(r.form.startDate),
        trDate(r.form.endDate),
        r.form.declaredDays,
        r.acceptedDays ?? '',
        r.logbookStatus ? LOGBOOK_STATUS_LABELS[r.logbookStatus] : 'Yüklenmedi',
        r.evaluationReceivedOn ? trDate(r.evaluationReceivedOn) : '',
        r.employerResult ?? '',
        CLOSING_STATE_LABELS[r.state],
      ]
        .map(csvCell)
        .join(';'),
    );
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="staj-arsivi-${today()}.csv"`);
    // Excel'in Türkçe karakterleri doğru açması için BOM; ayraç ; (Türkçe Excel varsayılanı)
    return '\uFEFF' + [head.join(';'), ...lines].join('\r\n') + '\r\n';
  });
}
