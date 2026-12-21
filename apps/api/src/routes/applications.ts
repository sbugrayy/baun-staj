import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type ApplicationForm,
  applicationFormSchema,
  type ApplicationStatus,
  type CheckReport,
  DOCUMENT_KINDS,
  type DocumentKind,
  STATUS_LABELS,
  toIso,
} from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, type SessionUser } from '../auth.js';
import { runCheck } from '../checklist/engine.js';
import type { CalendarEvent } from '../checklist/rules.js';
import type { AppDeps } from '../app.js';
import { ALLOWED_MIME, sniffMime } from '../lib/documents.js';
import { HttpError, notFound } from '../lib/http.js';
import { storedFileStream } from '../lib/files.js';
import { notify, notifyRole } from '../lib/notify.js';
import { inspectPdf, type PdfInspection } from '../lib/pdf-inspect.js';
import type { Sql } from '../db.js';
import type { CheckDocument } from '../checklist/rules.js';

/** Bir resim bu kadar farklı başvuruda varsa şablonun parçası (logo vb.) sayılır, tekrar sayılmaz. */
const TEMPLATE_IMAGE_MIN_APPS = 5;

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

interface ApplicationRow {
  id: string;
  studentId: string;
  status: ApplicationStatus;
  form: ApplicationForm;
  insistReason: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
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

function decisionText(decision: 'onayla' | 'reddet' | 'duzeltme', note?: string): string {
  const base =
    decision === 'onayla'
      ? 'Başvurunuz komisyon tarafından onaylandı. EK-1 formunuz ve EK-3 bilgileriniz staj bürosuna iletilecek.'
      : decision === 'reddet'
        ? 'Başvurunuz komisyon tarafından reddedildi.'
        : 'Komisyon başvurunuzda düzeltme istedi. Düzeltip yeniden gönderin.';
  return note ? `${base}\n\nKomisyon notu: ${note}` : base;
}

const EDITABLE: ApplicationStatus[] = ['taslak', 'ai_geri_cevirdi', 'duzeltme_istendi'];

const createSchema = z.object({ form: applicationFormSchema, kvkkConsent: z.literal(true, { errorMap: () => ({ message: 'KVKK açık rızası gerekli' }) }) });
const kindParam = z.object({ id: z.string().uuid(), kind: z.enum(DOCUMENT_KINDS) });
const idParam = z.object({ id: z.string().uuid() });

export async function applicationRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;

  async function load(id: string, user: SessionUser): Promise<ApplicationRow> {
    const [row] = await sql<ApplicationRow[]>`
      SELECT id, student_id AS "studentId", status, form, insist_reason AS "insistReason",
             submitted_at AS "submittedAt", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM applications WHERE id = ${id}`;
    if (!row) throw notFound('Başvuru');
    if (user.role === 'ogrenci' && row.studentId !== user.id) throw notFound('Başvuru');
    return row;
  }

  async function event(applicationId: string, actorId: string, type: string, note?: string) {
    await sql`INSERT INTO application_events (application_id, actor_id, type, note) VALUES (${applicationId}, ${actorId}, ${type}, ${note ?? null})`;
  }

  app.get('/api/applications', async (req) => {
    const user = requireUser(req);
    const { status } = z.object({ status: z.string().optional() }).parse(req.query);
    if (user.role === 'ogrenci') {
      return sql`
        SELECT id, status, form, submitted_at AS "submittedAt", updated_at AS "updatedAt"
        FROM applications WHERE student_id = ${user.id} ORDER BY created_at DESC`;
    }
    return sql`
      SELECT a.id, a.status, a.form, a.submitted_at AS "submittedAt", a.updated_at AS "updatedAt",
             a.insist_reason IS NOT NULL AS "insisted", u.full_name AS "studentName", u.student_no AS "studentNo",
             (SELECT verdict FROM check_runs c WHERE c.application_id = a.id ORDER BY created_at DESC LIMIT 1) AS "lastVerdict"
      FROM applications a JOIN users u ON u.id = a.student_id
      WHERE a.status <> 'taslak' ${status ? sql`AND a.status = ${status}` : sql``}
      ORDER BY a.submitted_at DESC NULLS LAST`;
  });

  app.post('/api/applications', async (req, reply) => {
    const user = requireUser(req, 'ogrenci');
    const { form } = createSchema.parse(req.body);
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO applications (student_id, form, internship_type, start_date, end_date, kvkk_consent_at)
      VALUES (${user.id}, ${sql.json(form)}, ${form.internshipType}, ${form.startDate}, ${form.endDate}, now())
      RETURNING id`;
    await event(row!.id, user.id, 'olusturuldu');
    reply.code(201);
    return { id: row!.id };
  });

  app.get('/api/applications/:id', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const row = await load(id, user);
    const [student] = await sql`SELECT full_name AS "fullName", student_no AS "studentNo", email FROM users WHERE id = ${row.studentId}`;
    const documents = await sql`
      SELECT kind, original_name AS "originalName", mime_type AS "mimeType", size_bytes AS "sizeBytes", uploaded_at AS "uploadedAt"
      FROM application_documents WHERE application_id = ${id} AND kind <> 'ek1_imzali' ORDER BY kind`;
    const [signedEk1] = await sql`
      SELECT original_name AS "originalName", mime_type AS "mimeType", size_bytes AS "sizeBytes", uploaded_at AS "uploadedAt"
      FROM application_documents WHERE application_id = ${id} AND kind = 'ek1_imzali'`;
    const [lastCheck] = await sql<{ report: CheckReport }[]>`
      SELECT report FROM check_runs WHERE application_id = ${id} ORDER BY created_at DESC LIMIT 1`;
    const events = await sql`
      SELECT e.type, e.note, e.created_at AS "createdAt", u.full_name AS "actorName"
      FROM application_events e LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.application_id = ${id} ORDER BY e.created_at`;
    const [bureauDispatch] = await sql`
      SELECT d.id, d.status, d.sent_at AS "sentAt" FROM bureau_dispatch_items i
      JOIN bureau_dispatches d ON d.id = i.dispatch_id WHERE i.application_id = ${id}`;
    return {
      ...row,
      student,
      documents,
      lastCheck: lastCheck?.report ?? null,
      events,
      editable: EDITABLE.includes(row.status),
      bureauDispatch: bureauDispatch ?? null,
      signedEk1: signedEk1 ?? null,
    };
  });

  // Staj bürosunun imzaladığı EK-1/EK-1A: öğrenci yalnız kendi başvurusununkini indirir
  app.get('/api/applications/:id/signed-ek1', async (req, reply) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    await load(id, user);
    const [doc] = await sql<{ storagePath: string; mimeType: string; originalName: string }[]>`
      SELECT storage_path AS "storagePath", mime_type AS "mimeType", original_name AS "originalName"
      FROM application_documents WHERE application_id = ${id} AND kind = 'ek1_imzali'`;
    if (!doc) throw notFound('İmzalı EK-1');
    const stream = await storedFileStream(doc.storagePath, 'İmzalı EK-1');
    reply.header('content-type', doc.mimeType);
    reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`);
    return reply.send(stream);
  });

  app.put('/api/applications/:id', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const row = await load(id, user);
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bu aşamada başvuru değiştirilemez');
    const form = applicationFormSchema.parse((req.body as { form?: unknown })?.form);
    await sql`
      UPDATE applications SET form = ${sql.json(form)}, internship_type = ${form.internshipType},
        start_date = ${form.startDate}, end_date = ${form.endDate}, updated_at = now()
      WHERE id = ${id}`;
    await event(id, user.id, 'guncellendi');
    return { ok: true };
  });

  app.post('/api/applications/:id/documents/:kind', async (req, reply) => {
    const user = requireUser(req, 'ogrenci');
    const { id, kind } = kindParam.parse(req.params);
    const row = await load(id, user);
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bu aşamada belge değiştirilemez');
    const file = await req.file();
    if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
    const buf = await file.toBuffer();
    const mime = sniffMime(buf);
    if (!mime) throw new HttpError(415, 'Yalnızca PDF, PNG, JPEG veya XLSX yüklenebilir');
    if (kind === 'ek3' && ALLOWED_MIME[mime] !== 'xlsx') throw new HttpError(415, 'EK-3 Excel (.xlsx) olmalı');
    if (kind !== 'ek3' && ALLOWED_MIME[mime] === 'xlsx') throw new HttpError(415, 'Bu belge PDF ya da görüntü olmalı');

    const dir = path.resolve(cfg.STORAGE_DIR, 'applications', id);
    await mkdir(dir, { recursive: true });
    const storagePath = path.join(dir, `${kind}-${randomUUID()}.${ALLOWED_MIME[mime]}`);
    await writeFile(storagePath, buf);
    const originalName = path.basename(file.filename || `${kind}.${ALLOWED_MIME[mime]}`).slice(0, 200);

    const [old] = await sql<{ storagePath: string }[]>`
      SELECT storage_path AS "storagePath" FROM application_documents WHERE application_id = ${id} AND kind = ${kind}`;
    // Yükleme anı madde 21'de "teslim" tarihidir; uygulama saati (deps.now) testte sabitlenebilsin diye ondan alınır.
    const uploadedAt = deps.now();
    await sql`
      INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path, uploaded_at)
      VALUES (${id}, ${kind}, ${originalName}, ${mime}, ${buf.length}, ${storagePath}, ${uploadedAt})
      ON CONFLICT (application_id, kind) DO UPDATE SET original_name = EXCLUDED.original_name,
        mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path,
        uploaded_at = EXCLUDED.uploaded_at`;
    if (old) await rm(old.storagePath, { force: true });
    await event(id, user.id, 'belge_yuklendi', kind);
    reply.code(201);
    return { ok: true, kind, mimeType: mime, sizeBytes: buf.length };
  });

  app.get('/api/applications/:id/documents/:kind', async (req, reply) => {
    const user = requireUser(req);
    const { id, kind } = kindParam.parse(req.params);
    await load(id, user);
    const [doc] = await sql<{ storagePath: string; mimeType: string; originalName: string }[]>`
      SELECT storage_path AS "storagePath", mime_type AS "mimeType", original_name AS "originalName"
      FROM application_documents WHERE application_id = ${id} AND kind = ${kind}`;
    if (!doc) throw notFound('Belge');
    const stream = await storedFileStream(doc.storagePath);
    reply.header('content-type', doc.mimeType);
    reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`);
    return reply.send(stream);
  });

  app.delete('/api/applications/:id/documents/:kind', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id, kind } = kindParam.parse(req.params);
    const row = await load(id, user);
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bu aşamada belge değiştirilemez');
    const [doc] = await sql<{ storagePath: string }[]>`
      DELETE FROM application_documents WHERE application_id = ${id} AND kind = ${kind} RETURNING storage_path AS "storagePath"`;
    if (doc) await rm(doc.storagePath, { force: true });
    return { ok: true };
  });

  // Gönder: AI ön kontrolü çalıştırır
  app.post('/api/applications/:id/submit', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const row = await load(id, user);
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Başvuru zaten gönderildi');

    const documents = await sql<{ kind: DocumentKind; mimeType: string; path: string; uploadedAt: string }[]>`
      SELECT kind, mime_type AS "mimeType", storage_path AS path,
             to_char(uploaded_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD"T"HH24:MI:SS') AS "uploadedAt"
      FROM application_documents WHERE application_id = ${id}`;
    const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays ORDER BY date`;
    const calendar = await sql<CalendarEvent[]>`
      SELECT academic_year AS "academicYear", kind, title, start_date AS start, end_date AS "end" FROM academic_calendar_events WHERE approved`;
    const approved = await sql<{ no: string }[]>`
      SELECT form->>'internshipNo' AS no FROM applications
      WHERE student_id = ${user.id} AND status = 'komisyon_onayladi' AND id <> ${id}`;

    const report = await runCheck({
      checklist: deps.checklist,
      provider: deps.llm,
      ctx: {
        form: applicationFormSchema.parse(row.form),
        user: { fullName: user.fullName, studentNo: user.studentNo, department: user.department },
        documents: [...documents],
        holidays: [...holidays],
        calendar: [...calendar],
        approvedInternshipNos: approved.map((a) => a.no),
        today: toIso(deps.now()),
      },
      inspect: (doc) => inspectAndRecord(sql, id, doc),
      log: (msg, err) => req.log.warn({ err }, msg),
    });

    const status: ApplicationStatus = report.verdict === 'gecti' ? 'komisyon_bekliyor' : 'ai_geri_cevirdi';
    await sql.begin(async (tx) => {
      await tx`INSERT INTO check_runs (application_id, verdict, report, model) VALUES (${id}, ${report.verdict}, ${tx.json(report as never)}, ${report.model ?? null})`;
      await tx`
        UPDATE applications SET status = ${status}, insist_reason = NULL, updated_at = now(),
          submitted_at = CASE WHEN ${status} = 'komisyon_bekliyor' THEN now() ELSE submitted_at END
        WHERE id = ${id}`;
    });
    await event(id, user.id, report.verdict === 'gecti' ? 'on_kontrol_gecti' : 'on_kontrol_geri_cevirdi');
    if (status === 'komisyon_bekliyor') {
      await notify(sql, user.id, 'Başvurunuz ön kontrolden geçti', 'Başvurunuz komisyon onayına gönderildi. Karar verilince bildirim alacaksınız.', `/basvurular/${id}`);
      await notifyRole(sql, 'komisyon', 'Yeni staj başvurusu', `${user.fullName} başvurusu ön kontrolden geçti.`, `/basvurular/${id}`);
    } else {
      await notify(sql, user.id, 'Başvurunuz ön kontrolde geri çevrildi', rejectionSummary(report), `/basvurular/${id}`);
    }
    return { status, report };
  });

  // Israr: AI geri çevirmesine rağmen gerekçeyle komisyona gönder
  app.post('/api/applications/:id/insist', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(20, 'Gerekçe en az 20 karakter olmalı').max(2000) }).parse(req.body);
    const row = await load(id, user);
    if (row.status !== 'ai_geri_cevirdi') throw new HttpError(409, 'Yalnızca ön kontrolde geri çevrilen başvuru için ısrar edilebilir');
    await sql`
      UPDATE applications SET status = 'komisyon_bekliyor', insist_reason = ${reason}, submitted_at = now(), updated_at = now()
      WHERE id = ${id}`;
    await event(id, user.id, 'israr_edildi', reason);
    await notifyRole(sql, 'komisyon', 'Israr edilen başvuru', `${user.fullName} ön kontrol bulgularına rağmen başvurusunu gönderdi.`, `/basvurular/${id}`);
    return { status: 'komisyon_bekliyor' };
  });

  // Komisyon kararı
  app.post('/api/applications/:id/decision', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    const body = z
      .object({ decision: z.enum(['onayla', 'reddet', 'duzeltme']), note: z.string().trim().max(2000).optional() })
      .refine((b) => b.decision === 'onayla' || (b.note && b.note.length >= 5), { message: 'Ret ve düzeltme için açıklama yazın' })
      .parse(req.body);
    const row = await load(id, user);
    if (row.status !== 'komisyon_bekliyor') throw new HttpError(409, 'Başvuru komisyon onayı beklemiyor');
    const status: ApplicationStatus =
      body.decision === 'onayla' ? 'komisyon_onayladi' : body.decision === 'reddet' ? 'komisyon_reddetti' : 'duzeltme_istendi';
    await sql`UPDATE applications SET status = ${status}, updated_at = now() WHERE id = ${id}`;
    await event(id, user.id, `komisyon_${body.decision}`, body.note);
    await notify(sql, row.studentId, `Başvurunuz: ${STATUS_LABELS[status]}`, decisionText(body.decision, body.note), `/basvurular/${id}`);
    return { status };
  });

}
