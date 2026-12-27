import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
  addDays,
  type ApplicationForm,
  applicationFormSchema,
  type ApplicationStatus,
  type CheckReport,
  DOCUMENT_KINDS,
  isValidIso,
  STATUS_LABELS,
} from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireUser, type SessionUser } from '../auth.js';
import type { AppDeps } from '../app.js';
import { ALLOWED_MIME, sniffMime } from '../lib/documents.js';
import { HttpError, notFound } from '../lib/http.js';
import { AttemptLimiter } from '../lib/rate-limit.js';
import { openOfficeZip } from '../lib/xlsx.js';
import { storedFileStream, storeFile } from '../lib/files.js';
import { notify, notifyRole } from '../lib/notify.js';
import { deleteBlock, deleteByCommission, deleteOwnApplication, removalState, withdrawApplication, withdrawBlock } from '../lib/remove-application.js';
import { readUpload } from '../lib/upload.js';

export { inspectAndRecord, rejectionSummary } from '../checklist/queue.js';

interface ApplicationRow {
  id: string;
  studentId: string;
  status: ApplicationStatus;
  form: ApplicationForm;
  insistReason: string | null;
  checkRequestedAt: string | null;
  checkError: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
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

const EDITABLE: ApplicationStatus[] = ['taslak', 'on_kontrol_hatasi', 'ai_geri_cevirdi', 'duzeltme_istendi'];

/** Öğrencinin aynı anda açık tutabileceği, komisyona henüz ulaşmamış başvuru sayısı. */
const MAX_OPEN_APPLICATIONS = 5;

/** Kayıtlı eski formlar da okunabilsin diye tarih sırası ortak şemada değil, yazma uçlarında denetlenir. */
const formInput = applicationFormSchema.superRefine((f, ctx) => {
  if (!isValidIso(f.startDate) || !isValidIso(f.endDate)) return; // geçersiz tarihi şemanın kendisi bildirir
  if (f.endDate < f.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Bitiş tarihi başlangıçtan önce olamaz' });
  else if (f.endDate > addDays(f.startDate, 366)) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Staj bir yıldan uzun olamaz' });
});
const createSchema = z.object({ form: formInput, kvkkConsent: z.literal(true, { errorMap: () => ({ message: 'KVKK açık rızası gerekli' }) }) });
const kindParam = z.object({ id: z.string().uuid(), kind: z.enum(DOCUMENT_KINDS) });
const idParam = z.object({ id: z.string().uuid() });

export async function applicationRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const dailyChecks = new AttemptLimiter(cfg.STUDENT_DAILY_CHECKS, 24 * 60 * 60_000, 'Bugünkü ön kontrol hakkınız doldu.');

  async function load(id: string, user: SessionUser): Promise<ApplicationRow> {
    const [row] = await sql<ApplicationRow[]>`
      SELECT id, student_id AS "studentId", status, form, insist_reason AS "insistReason",
             check_requested_at AS "checkRequestedAt", check_error AS "checkError",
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
        SELECT id, status, form, submitted_at AS "submittedAt", updated_at AS "updatedAt",
               check_requested_at AS "checkRequestedAt", check_error AS "checkError"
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
    const row = await sql.begin(async (tx) => {
      // Kullanıcı satırı kilitlenir: aynı anda gelen istekler sınırı birlikte aşamaz
      await tx`SELECT 1 FROM users WHERE id = ${user.id} FOR UPDATE`;
      const [open] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM applications WHERE student_id = ${user.id} AND status IN ${tx([...EDITABLE, 'on_kontrolde'])}`;
      if (open!.count >= MAX_OPEN_APPLICATIONS) {
        throw new HttpError(409, `Tamamlanmamış ${MAX_OPEN_APPLICATIONS} başvurunuz var. Yeni başvuru için birini tamamlayın ya da silin.`);
      }
      const [created] = await tx<{ id: string }[]>`
        INSERT INTO applications (student_id, form, internship_type, start_date, end_date, kvkk_consent_at)
        VALUES (${user.id}, ${tx.json(form)}, ${form.internshipType}, ${form.startDate}, ${form.endDate}, now())
        RETURNING id`;
      return created;
    });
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
    const removal = await removalState(sql, id);
    if (!removal) throw notFound('Başvuru');
    return {
      ...row,
      student,
      documents,
      lastCheck: lastCheck?.report ?? null,
      events,
      editable: EDITABLE.includes(row.status),
      canDelete: user.role === 'komisyon' || (user.role === 'ogrenci' && !deleteBlock(removal)),
      canWithdraw: user.role === 'ogrenci' && !withdrawBlock(removal),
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
    const form = formInput.parse((req.body as { form?: unknown })?.form);
    const saved = await sql`
      UPDATE applications SET form = ${sql.json(form)}, internship_type = ${form.internshipType},
        start_date = ${form.startDate}, end_date = ${form.endDate}, updated_at = now()
      WHERE id = ${id} AND status IN ${sql(EDITABLE)} RETURNING id`;
    if (!saved.length) throw new HttpError(409, 'Bu aşamada başvuru değiştirilemez');
    await event(id, user.id, 'guncellendi');
    return { ok: true };
  });

  app.post('/api/applications/:id/documents/:kind', async (req, reply) => {
    const user = requireUser(req, 'ogrenci');
    const { id, kind } = kindParam.parse(req.params);
    const row = await load(id, user);
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Bu aşamada belge değiştirilemez');
    const { buf, filename } = await readUpload(req, cfg.MAX_UPLOAD_MB);
    const mime = sniffMime(buf);
    if (!mime) throw new HttpError(415, 'Yalnızca PDF, PNG, JPEG veya XLSX yüklenebilir');
    if (kind === 'ek3' && ALLOWED_MIME[mime] !== 'xlsx') throw new HttpError(415, 'EK-3 Excel (.xlsx) olmalı');
    if (kind === 'ek3') {
      // Bozuk dosyayı ön kontrol (E07) açıklamasıyla geri çevirir; burada yalnız aşırı büyük dosya durdurulur
      await openOfficeZip(buf).catch((err) => {
        if (err instanceof HttpError) throw err;
      });
    }
    if (kind !== 'ek3' && ALLOWED_MIME[mime] === 'xlsx') throw new HttpError(415, 'Bu belge PDF ya da görüntü olmalı');

    const storagePath = path.resolve(cfg.STORAGE_DIR, 'applications', id, `${kind}-${randomUUID()}.${ALLOWED_MIME[mime]}`);
    const originalName = path.basename(filename || `${kind}.${ALLOWED_MIME[mime]}`).slice(0, 200);

    const [old] = await sql<{ storagePath: string }[]>`
      SELECT storage_path AS "storagePath" FROM application_documents WHERE application_id = ${id} AND kind = ${kind}`;
    // Yükleme anı madde 21'de "teslim" tarihidir; uygulama saati (deps.now) testte sabitlenebilsin diye ondan alınır.
    const uploadedAt = deps.now();
    await storeFile(storagePath, buf, () => sql`
      INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path, uploaded_at)
      VALUES (${id}, ${kind}, ${originalName}, ${mime}, ${buf.length}, ${storagePath}, ${uploadedAt})
      ON CONFLICT (application_id, kind) DO UPDATE SET original_name = EXCLUDED.original_name,
        mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path,
        uploaded_at = EXCLUDED.uploaded_at`);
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

  // Gönder: başvuruyu ön kontrol kuyruğuna koyar. AI kontrolü arka planda çalışır (Evren'de dakikalar sürebilir);
  // öğrenci beklemez, sonuç sistem içi ve Telegram bildirimiyle gelir.
  app.post('/api/applications/:id/submit', async (req, reply) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const row = await load(id, user);
    if (row.status === 'on_kontrolde') throw new HttpError(409, 'Başvurunuz zaten ön değerlendirmede');
    if (!EDITABLE.includes(row.status)) throw new HttpError(409, 'Başvuru zaten gönderildi');
    dailyChecks.take(user.id);
    const [queued] = await sql`
      UPDATE applications SET status = 'on_kontrolde', check_requested_at = now(), check_started_at = NULL,
        check_attempts = 0, check_error = NULL, updated_at = now()
      WHERE id = ${id} AND status IN ${sql(EDITABLE)} RETURNING id`;
    if (!queued) {
      dailyChecks.release(user.id);
      throw new HttpError(409, 'Başvuru zaten gönderildi');
    }
    await event(id, user.id, 'on_kontrole_gonderildi');
    app.checks.kick();
    reply.code(202);
    return { status: 'on_kontrolde' as ApplicationStatus };
  });

  // Israr: AI geri çevirmesine rağmen gerekçeyle komisyona gönder
  app.post('/api/applications/:id/insist', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(20, 'Gerekçe en az 20 karakter olmalı').max(2000) }).parse(req.body);
    const row = await load(id, user);
    if (row.status !== 'ai_geri_cevirdi') throw new HttpError(409, 'Yalnızca ön kontrolde geri çevrilen başvuru için ısrar edilebilir');
    const sent = await sql`
      UPDATE applications SET status = 'komisyon_bekliyor', insist_reason = ${reason}, submitted_at = now(), updated_at = now()
      WHERE id = ${id} AND status = 'ai_geri_cevirdi' RETURNING id`;
    if (!sent.length) throw new HttpError(409, 'Başvuru zaten komisyona gönderildi');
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
    // İki komisyon üyesi aynı anda karar verirse yalnız ilki geçerli olur; öğrenciye çelişen bildirim gitmez
    const decided = await sql`
      UPDATE applications SET status = ${status}, updated_at = now()
      WHERE id = ${id} AND status = 'komisyon_bekliyor' RETURNING id`;
    if (!decided.length) throw new HttpError(409, 'Bu başvuru için az önce başka bir komisyon üyesi karar verdi');
    await event(id, user.id, `komisyon_${body.decision}`, body.note);
    await notify(sql, row.studentId, `Başvurunuz: ${STATUS_LABELS[status]}`, decisionText(body.decision, body.note), `/basvurular/${id}`);
    return { status };
  });

  // Geri çekme: komisyona ulaşmış başvurudan öğrenci vazgeçer; kayıt kalır, staj bürosuna gitmez
  app.post('/api/applications/:id/withdraw', async (req) => {
    const user = requireUser(req, 'ogrenci');
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().max(1000).optional() }).parse(req.body ?? {});
    await load(id, user);
    await withdrawApplication(sql, id, user.id, reason || undefined);
    await notifyRole(sql, 'komisyon', 'Başvuru geri çekildi', `${user.fullName} staj başvurusunu geri çekti.${reason ? ` Neden: ${reason}` : ''}`, `/basvurular/${id}`);
    return { status: 'geri_cekildi' as ApplicationStatus };
  });

  // Kalıcı silme: öğrenci yalnız komisyona ulaşmamış başvurusunu, komisyon gerekçeyle her başvuruyu
  app.delete('/api/applications/:id', async (req) => {
    const user = requireUser(req, 'ogrenci', 'komisyon');
    const { id } = idParam.parse(req.params);
    const row = await load(id, user);
    const log = (msg: string, err?: unknown) => app.log.error({ err }, msg);
    if (user.role === 'ogrenci') {
      await deleteOwnApplication(sql, cfg.STORAGE_DIR, id, log);
      return { ok: true };
    }
    const body = z
      .object({ reason: z.string().trim().min(5, 'Silme nedenini yazın').max(1000), studentNo: z.string().trim() })
      .parse(req.body ?? {});
    // Yanlış başvurunun silinmesine karşı: komisyon öğrenci numarasını elle yazar
    if (body.studentNo !== row.form.studentNo) throw new HttpError(400, 'Yazdığınız öğrenci numarası bu başvurununkiyle aynı değil');
    const { studentId, keptDispatch } = await deleteByCommission(sql, cfg.STORAGE_DIR, id, { userId: user.id, reason: body.reason }, log);
    await notify(sql, studentId, 'Başvurunuz silindi', `Staj komisyonu ${row.form.companyName} işyerindeki staj başvurunuzu ve belgelerini kalıcı olarak sildi.\n\nNeden: ${body.reason}`, '/basvurular');
    return { ok: true, keptDispatch };
  });
}
