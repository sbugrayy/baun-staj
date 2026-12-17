import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type ApplicationForm,
  type ApplicationStatus,
  CLOSING_STATE_LABELS,
  closingState,
  EVALUATION_FORM_CHANNEL_LABELS,
  EVALUATION_FORM_CHANNELS,
  isValidIso,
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
import { notify, notifyRole } from '../lib/notify.js';
import { reportHeadline, reviewLogbook } from '../logbook/service.js';

interface AppRow {
  id: string;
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
  })
  .refine((b) => b.decision === 'kabul' || (b.note && b.note.length >= 5), { message: 'Ret ve düzeltme için açıklama yazın', path: ['note'] });

const evaluationQuery = z.object({
  receivedVia: z.enum(EVALUATION_FORM_CHANNELS),
  receivedOn: z.string().refine(isValidIso, 'Tarih YYYY-AA-GG olmalı'),
  employerResult: z.enum(['olumlu', 'olumsuz']).optional(),
  note: z.string().trim().max(1000).optional(),
});

const archiveQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  q: z.string().trim().max(100).optional(),
  state: z.string().optional(),
});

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

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function logbookRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const today = () => toIso(deps.now());
  const reviewDeps = { sql, llm: deps.llm, now: deps.now, log: (msg: string, err?: unknown) => app.log.warn({ err }, msg) };

  async function loadApp(id: string, user: SessionUser): Promise<AppRow> {
    const [row] = await sql<AppRow[]>`
      SELECT a.id, a.student_id AS "studentId", a.status, a.form, u.full_name AS "studentName", u.student_no AS "studentNo"
      FROM applications a JOIN users u ON u.id = a.student_id WHERE a.id = ${id}`;
    if (!row || (user.role === 'ogrenci' && row.studentId !== user.id)) throw notFound('Başvuru');
    return row;
  }

  async function loadLogbook(applicationId: string): Promise<LogbookRow | undefined> {
    const [row] = await sql<LogbookRow[]>`
      SELECT l.id, l.status, l.original_name AS "originalName", l.size_bytes AS "sizeBytes", l.page_count AS "pageCount",
             l.storage_path AS "storagePath", l.version, l.uploaded_at AS "uploadedAt", l.accepted_days AS "acceptedDays",
             l.decision_note AS "decisionNote", l.decided_at AS "decidedAt", u.full_name AS "decidedByName"
      FROM logbooks l LEFT JOIN users u ON u.id = l.decided_by WHERE l.application_id = ${applicationId}`;
    return row;
  }

  async function latestReview(logbookId: string): Promise<LogbookReport | null> {
    const [r] = await sql<{ report: LogbookReport }[]>`
      SELECT report FROM logbook_reviews WHERE logbook_id = ${logbookId} ORDER BY created_at DESC LIMIT 1`;
    return r?.report ?? null;
  }

  async function event(applicationId: string, actorId: string, type: string, note?: string) {
    await sql`INSERT INTO application_events (application_id, actor_id, type, note) VALUES (${applicationId}, ${actorId}, ${type}, ${note ?? null})`;
  }

  function sendFile(reply: FastifyReply, file: string, mime: string, name: string) {
    reply.header('content-type', mime);
    reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
    reply.header('cache-control', 'private, no-store');
    return reply.send(createReadStream(file));
  }

  // Staj sonrası durum: defter, son AI raporu, sicil fişi (öğrenci yalnız ulaştığını görür)
  app.get('/api/applications/:id/logbook', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const a = await loadApp(id, user);
    const lb = await loadLogbook(id);
    const review = lb ? await latestReview(lb.id) : null;
    const [ev] = await sql`
      SELECT e.received_via AS "receivedVia", e.received_on AS "receivedOn", e.employer_result AS "employerResult", e.note,
             e.original_name AS "originalName", e.size_bytes AS "sizeBytes", e.uploaded_at AS "uploadedAt", u.full_name AS "uploadedByName"
      FROM evaluation_forms e JOIN users u ON u.id = e.uploaded_by WHERE e.application_id = ${id}`;
    const isStudent = user.role === 'ogrenci';
    const t = today();
    const { storagePath: _p, ...logbook } = lb ?? ({} as LogbookRow);
    return {
      applicable: a.status === 'komisyon_onayladi',
      uploadOpensOn: a.form.endDate,
      canUpload:
        isStudent && a.status === 'komisyon_onayladi' && t >= a.form.endDate && (!lb || STUDENT_REPLACEABLE.includes(lb.status)),
      state: closingState(a.form.endDate, t, lb?.status ?? null, !!ev),
      logbook: lb ? logbook : null,
      review,
      evaluationForm: ev ? (isStudent ? { receivedOn: ev.receivedOn } : ev) : null,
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

    const file = await req.file({ limits: { fileSize: cfg.LOGBOOK_MAX_MB * 1024 * 1024, files: 1 } });
    if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
    const buf = await file.toBuffer();
    if (sniffMime(buf) !== 'application/pdf') throw new HttpError(415, 'Staj defteri PDF olmalı');

    const dir = path.resolve(cfg.STORAGE_DIR, 'logbooks', id);
    await mkdir(dir, { recursive: true });
    const version = (old?.version ?? 0) + 1;
    const storagePath = path.join(dir, `defter-v${version}-${randomUUID()}.pdf`);
    await writeFile(storagePath, buf);
    const originalName = path.basename(file.filename || 'staj-defteri.pdf').slice(0, 200);

    const [row] = await sql<{ id: string }[]>`
      INSERT INTO logbooks (application_id, original_name, size_bytes, storage_path, version)
      VALUES (${id}, ${originalName}, ${buf.length}, ${storagePath}, ${version})
      ON CONFLICT (application_id) DO UPDATE SET status = 'komisyon_bekliyor', original_name = EXCLUDED.original_name,
        size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path, version = EXCLUDED.version,
        page_count = NULL, uploaded_at = now(), accepted_days = NULL, decision_note = NULL, decided_by = NULL, decided_at = NULL
      RETURNING id`;
    if (old) await rm(old.storagePath, { force: true });
    await event(id, user.id, 'defter_yuklendi', version > 1 ? `${version}. sürüm` : undefined);

    const report = await reviewLogbook(reviewDeps, row!.id);
    const headline = reportHeadline(report);
    await notify(
      sql,
      user.id,
      'Staj defteriniz alındı',
      `Defteriniz komisyon incelemesine gönderildi. ${headline} Uyarıları başvuru sayfanızda görebilir, gerekirse komisyon karar vermeden defteri yeniden yükleyebilirsiniz.`,
      `/basvurular/${id}`,
    );
    await notifyRole(sql, 'komisyon', 'Staj defteri yüklendi', `${a.studentName} (Staj-${a.form.internshipNo}, ${a.form.companyName}) defterini yükledi. ${headline}`, `/basvurular/${id}`);
    reply.code(201);
    return { status: 'komisyon_bekliyor', version, report };
  });

  app.get('/api/applications/:id/logbook/file', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const lb = await loadLogbook(id);
    if (!lb) throw notFound('Staj defteri');
    return sendFile(reply, lb.storagePath, 'application/pdf', lb.originalName);
  });

  app.post('/api/applications/:id/logbook/review', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const lb = await loadLogbook(id);
    if (!lb) throw notFound('Staj defteri');
    return { report: await reviewLogbook(reviewDeps, lb.id) };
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
    await sql`
      UPDATE logbooks SET status = ${status}, accepted_days = ${accepted ?? null}, decision_note = ${body.note ?? null},
        decided_by = ${user.id}, decided_at = now()
      WHERE id = ${lb.id}`;
    await event(id, user.id, `defter_${body.decision}`, [accepted !== undefined ? `${accepted} gün` : '', body.note ?? ''].filter(Boolean).join(' · ') || undefined);
    await notify(sql, a.studentId, `Staj defteri: ${LOGBOOK_STATUS_LABELS[status]}`, decisionText(body.decision, declared, accepted, body.note), `/basvurular/${id}`);
    return { status, acceptedDays: accepted ?? null };
  });

  // Defter kuyruğu (komisyon)
  app.get('/api/logbooks', async (req) => {
    requireUser(req, 'komisyon', 'danisman');
    const { status } = z.object({ status: z.enum(['komisyon_bekliyor', 'duzeltme_istendi', 'kabul', 'ret', 'yuklenmedi']).optional() }).parse(req.query);
    if (status === 'yuklenmedi') {
      return sql`
        SELECT a.id AS "applicationId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo", NULL AS status
        FROM applications a JOIN users u ON u.id = a.student_id
        WHERE a.status = 'komisyon_onayladi' AND a.end_date <= ${today()}
          AND NOT EXISTS (SELECT 1 FROM logbooks l WHERE l.application_id = a.id)
        ORDER BY a.end_date`;
    }
    return sql`
      SELECT a.id AS "applicationId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo",
             l.status, l.version, l.uploaded_at AS "uploadedAt", l.accepted_days AS "acceptedDays", l.page_count AS "pageCount",
             (SELECT count(*)::int FROM jsonb_array_elements(r.report->'analysis'->'warnings') w WHERE w->>'severity' = 'uyari') AS "warningCount",
             (r.report->'ai') IS NOT NULL AND (r.report->'ai') <> 'null'::jsonb AS "hasAi",
             EXISTS (SELECT 1 FROM evaluation_forms e WHERE e.application_id = a.id) AS "hasEvaluation"
      FROM logbooks l
      JOIN applications a ON a.id = l.application_id
      JOIN users u ON u.id = a.student_id
      LEFT JOIN LATERAL (SELECT report FROM logbook_reviews WHERE logbook_id = l.id ORDER BY created_at DESC LIMIT 1) r ON true
      ${status ? sql`WHERE l.status = ${status}` : sql``}
      ORDER BY l.uploaded_at`;
  });

  // Sicil fişi: işyerinden gelen formu komisyon ya da staj bürosu tarayıp yükler
  app.post('/api/applications/:id/evaluation-form', async (req, reply) => {
    const user = requireUser(req, 'komisyon', 'staj_burosu');
    const { id } = idParam.parse(req.params);
    const q = evaluationQuery.parse(req.query);
    if (q.receivedOn > today()) throw new HttpError(400, 'Teslim tarihi bugünden sonra olamaz');
    const a = await loadApp(id, user);
    if (a.status !== 'komisyon_onayladi') throw new HttpError(409, 'Sicil fişi yalnızca onaylı staj için arşivlenir');
    const file = await req.file({ limits: { fileSize: cfg.LOGBOOK_MAX_MB * 1024 * 1024, files: 1 } });
    if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
    const buf = await file.toBuffer();
    const mime = sniffMime(buf);
    if (!mime || ALLOWED_MIME[mime] === 'xlsx') throw new HttpError(415, 'Sicil fişi PDF, PNG ya da JPEG olmalı');

    const dir = path.resolve(cfg.STORAGE_DIR, 'evaluation-forms', id);
    await mkdir(dir, { recursive: true });
    const storagePath = path.join(dir, `sicil-${randomUUID()}.${ALLOWED_MIME[mime]}`);
    await writeFile(storagePath, buf);
    const originalName = path.basename(file.filename || `sicil-fisi.${ALLOWED_MIME[mime]}`).slice(0, 200);
    const [old] = await sql<{ storagePath: string }[]>`SELECT storage_path AS "storagePath" FROM evaluation_forms WHERE application_id = ${id}`;
    await sql`
      INSERT INTO evaluation_forms (application_id, received_via, received_on, employer_result, note, original_name, mime_type, size_bytes, storage_path, uploaded_by)
      VALUES (${id}, ${q.receivedVia}, ${q.receivedOn}, ${q.employerResult ?? null}, ${q.note ?? null}, ${originalName}, ${mime}, ${buf.length}, ${storagePath}, ${user.id})
      ON CONFLICT (application_id) DO UPDATE SET received_via = EXCLUDED.received_via, received_on = EXCLUDED.received_on,
        employer_result = EXCLUDED.employer_result, note = EXCLUDED.note, original_name = EXCLUDED.original_name,
        mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path,
        uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`;
    if (old) await rm(old.storagePath, { force: true });
    await event(id, user.id, 'sicil_fisi_alindi', EVALUATION_FORM_CHANNEL_LABELS[q.receivedVia]);
    if (!old) {
      await notify(
        sql,
        a.studentId,
        'Sicil fişiniz ulaştı',
        `${a.form.companyName} tarafından gönderilen staj sicil fişiniz ${trDate(q.receivedOn)} tarihinde bölüme ulaştı ve arşivlendi.`,
        `/basvurular/${id}`,
      );
    }
    reply.code(201);
    return { ok: true };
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
    const user = requireUser(req, 'komisyon', 'staj_burosu');
    const { id } = idParam.parse(req.params);
    await loadApp(id, user);
    const [ev] = await sql<{ storagePath: string }[]>`DELETE FROM evaluation_forms WHERE application_id = ${id} RETURNING storage_path AS "storagePath"`;
    if (!ev) throw notFound('Sicil fişi');
    await rm(ev.storagePath, { force: true });
    await event(id, user.id, 'sicil_fisi_silindi');
    return { ok: true };
  });

  // Arşiv: onaylı stajların kapanış durumu (defter + sicil fişi)
  async function archiveRows(query: unknown) {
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
      }[]
    >`
      SELECT a.id AS "applicationId", a.form, u.full_name AS "studentName", u.student_no AS "studentNo", a.end_date AS "endDate",
             l.status AS "logbookStatus", l.accepted_days AS "acceptedDays", l.decided_at AS "logbookDecidedAt",
             e.received_on AS "evaluationReceivedOn", e.received_via AS "evaluationVia", e.employer_result AS "employerResult"
      FROM applications a
      JOIN users u ON u.id = a.student_id
      LEFT JOIN logbooks l ON l.application_id = a.id
      LEFT JOIN evaluation_forms e ON e.application_id = a.id
      WHERE a.status = 'komisyon_onayladi'
        ${q.year ? sql`AND extract(year FROM a.start_date) = ${q.year}` : sql``}
        ${like ? sql`AND (u.full_name ILIKE ${like} OR u.student_no ILIKE ${like} OR a.form->>'companyName' ILIKE ${like})` : sql``}
      ORDER BY a.start_date DESC, u.full_name`;
    const t = today();
    const out = rows.map((r) => ({ ...r, state: closingState(r.endDate, t, r.logbookStatus, !!r.evaluationReceivedOn) }));
    return q.state ? out.filter((r) => r.state === q.state) : out;
  }

  app.get('/api/archive', async (req) => {
    requireUser(req, ...STAFF);
    const rows = await archiveRows(req.query);
    const [years] = await sql<{ years: number[] }[]>`
      SELECT coalesce(array_agg(DISTINCT extract(year FROM start_date)::int ORDER BY extract(year FROM start_date)::int DESC), '{}') AS years
      FROM applications WHERE status = 'komisyon_onayladi'`;
    return { rows, years: years?.years ?? [] };
  });

  app.get('/api/archive.csv', async (req, reply) => {
    requireUser(req, ...STAFF);
    const rows = await archiveRows(req.query);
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
