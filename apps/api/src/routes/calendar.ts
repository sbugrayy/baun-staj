import { egitimYili, isValidIso, toIso, validateTakvim } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';
import { ExtractionError, takvimSchema } from '../calendar/extract.js';
import { importPdf, loadCalendars, recompute, saveCalendar, syncFromWeb } from '../calendar/service.js';
import { HttpError, notFound } from '../lib/http.js';
import { sniffMime } from '../lib/documents.js';

const yearParam = z.object({ year: z.string().regex(/^\d{4}-\d{4}$/) });
const idParam = z.object({ id: z.string().uuid() });
const iso = z.string().refine(isValidIso, 'Geçersiz tarih');

/** Komisyonun akademik takvimi görüp onayladığı ve düzelttiği yönetim uçları. */
export async function calendarRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql } = deps;
  const komisyon = (req: Parameters<typeof requireUser>[0]) => requireUser(req, 'komisyon');
  const today = () => toIso(deps.now());
  const recalc = () => recompute(sql, today());

  app.get('/api/admin/calendar', async (req) => {
    komisyon(req);
    const calendars = await loadCalendars(sql);
    const events = await sql`
      SELECT id, academic_year AS "academicYear", kind, title, start_date AS start, end_date AS "end",
             source, approved, overridden
      FROM academic_calendar_events ORDER BY start_date, kind`;
    const observations = await sql`
      SELECT id, academic_year AS "academicYear", kind, start_date AS start, end_date AS "end", source
      FROM calendar_observations ORDER BY academic_year`;
    const [lastSync] = await sql`
      SELECT started_at AS "startedAt", ok, message FROM calendar_sync_runs ORDER BY started_at DESC LIMIT 1`;
    return { calendars, events, observations, lastSync: lastSync ?? null, pageUrl: deps.cfg.CALENDAR_PAGE_URL, currentYear: egitimYili(today()) };
  });

  // Takvim sayfasından şimdi çek
  app.post('/api/admin/calendar/sync', async (req) => {
    komisyon(req);
    return syncFromWeb({ sql, llm: deps.llm, pageUrl: deps.cfg.CALENDAR_PAGE_URL, fetchImpl: deps.fetchImpl, today: today() });
  });

  // Sunucu takvim sayfasına erişemezse PDF elle yüklenir
  app.post('/api/admin/calendar/upload', async (req) => {
    komisyon(req);
    const file = await req.file();
    if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
    const buf = await file.toBuffer();
    if (sniffMime(buf) !== 'application/pdf') throw new HttpError(415, 'Akademik takvim PDF olmalı');
    const yearField = (file.fields.academicYear as { value?: string } | undefined)?.value;
    const academicYear = yearField && /^\d{4}-\d{4}$/.test(yearField) ? yearField : undefined;
    if (academicYear && academicYear < egitimYili(today()))
      throw new HttpError(400, 'Geçmiş yılların takvimi AI ile okunmaz; gerekirse tarihleri elle düzeltin.');
    try {
      const r = await importPdf(sql, deps.llm, buf, { academicYear, force: true, sourceUrl: null, minYear: egitimYili(today()) });
      await recalc();
      return r;
    } catch (err) {
      if (err instanceof ExtractionError) throw new HttpError(422, `${err.message}. Tarihleri elle girebilirsiniz.`);
      throw err;
    }
  });

  // Tarihleri elle gir / düzelt
  app.put('/api/admin/calendar/:year', async (req) => {
    komisyon(req);
    const { year } = yearParam.parse(req.params);
    const data = takvimSchema.parse((req.body as { data?: unknown })?.data);
    if (data.academicYear !== year) throw new HttpError(400, 'Eğitim-öğretim yılı adresle uyuşmuyor');
    const errors = validateTakvim(data);
    if (errors.length) throw new HttpError(400, 'Tarihler tutarsız', errors);
    const changed = await saveCalendar(sql, { data, extraction: 'elle' });
    await recalc();
    return { ok: true, changed };
  });

  app.post('/api/admin/calendar/:year/approve', async (req) => {
    const user = komisyon(req);
    const { year } = yearParam.parse(req.params);
    const [row] = await sql`
      UPDATE academic_calendars SET status = 'onaylandi', approved_by = ${user.id}, approved_at = now()
      WHERE academic_year = ${year} RETURNING academic_year`;
    if (!row) throw notFound('Takvim');
    await recalc();
    return { ok: true };
  });

  app.post('/api/admin/calendar/:year/unapprove', async (req) => {
    komisyon(req);
    const { year } = yearParam.parse(req.params);
    await sql`UPDATE academic_calendars SET status = 'taslak', approved_by = NULL, approved_at = NULL WHERE academic_year = ${year}`;
    await recalc();
    return { ok: true };
  });

  // Türetilen bir pencereyi elle düzelt (yeniden hesaplamada korunur)
  app.put('/api/admin/calendar/events/:id', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const body = z.object({ start: iso, end: iso }).parse(req.body);
    if (body.end < body.start) throw new HttpError(400, 'Bitiş başlangıçtan önce olamaz');
    const [row] = await sql`
      UPDATE academic_calendar_events SET start_date = ${body.start}, end_date = ${body.end}, overridden = true
      WHERE id = ${id} AND source = 'turetilmis' RETURNING id`;
    if (!row) throw notFound('Türetilmiş pencere');
    return { ok: true };
  });

  // Elle düzeltmeyi geri al: kuralın hesapladığı tarihe dön
  app.delete('/api/admin/calendar/events/:id/override', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    await sql`UPDATE academic_calendar_events SET overridden = false WHERE id = ${id} AND source = 'turetilmis'`;
    await recalc();
    return { ok: true };
  });

  // Bölümün bir yıl gerçekte uyguladığı başvuru tarihleri (kural bunlardan öğrenilir)
  app.put('/api/admin/calendar/observations/:year', async (req) => {
    komisyon(req);
    const { year } = yearParam.parse(req.params);
    const body = z.object({ start: iso, end: iso, source: z.string().trim().min(3).max(300) }).parse(req.body);
    if (body.end < body.start) throw new HttpError(400, 'Bitiş başlangıçtan önce olamaz');
    await sql`
      INSERT INTO calendar_observations (academic_year, kind, start_date, end_date, source)
      VALUES (${year}, 'yaz_basvuru', ${body.start}, ${body.end}, ${body.source})
      ON CONFLICT (academic_year, kind) DO UPDATE SET start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, source = EXCLUDED.source`;
    await recalc();
    return { ok: true };
  });

  app.delete('/api/admin/calendar/observations/:year', async (req) => {
    komisyon(req);
    const { year } = yearParam.parse(req.params);
    await sql`DELETE FROM calendar_observations WHERE academic_year = ${year}`;
    await recalc();
    return { ok: true };
  });
}
