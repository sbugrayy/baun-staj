import { addDays, computeEndDate, countWorkdays, isValidIso } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';

export async function metaRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql } = deps;

  app.get('/api/health', async () => {
    await sql`SELECT 1`;
    return { ok: true, llm: deps.llm.name, checklist: deps.checklist.version };
  });

  app.get('/api/meta/checklist', async () => ({
    version: deps.checklist.version,
    items: deps.checklist.items.map((i) => ({
      id: i.id,
      no: i.no,
      grup: i.grup,
      bolum: i.bolum,
      baslik: i.baslik,
      onem: i.onem,
      yontem: i.yontem,
      kural: i.kural,
      kosullar: i.kosullar,
    })),
    definitions: deps.checklist.definitions,
  }));

  app.get('/api/meta/holidays', async () => sql`SELECT date, name FROM holidays ORDER BY date`);

  app.get('/api/meta/calendar', async () =>
    sql`SELECT academic_year AS "academicYear", kind, title, start_date AS start, end_date AS "end", source
        FROM academic_calendar_events WHERE approved ORDER BY start_date`,
  );

  // Formda canlı iş günü önizlemesi
  app.get('/api/meta/workdays', async (req) => {
    const q = z
      .object({
        start: z.string().refine(isValidIso),
        end: z.string().refine(isValidIso).optional(),
        days: z.coerce.number().int().min(1).max(60).optional(),
        saturday: z.enum(['true', 'false']).default('false'),
        weekdays: z.string().optional(),
      })
      .refine((v) => !v.end || !isValidIso(v.end) || !isValidIso(v.start) || (v.end >= v.start && v.end <= addDays(v.start, 366)), { message: 'Bitiş, başlangıçtan sonraki bir yıl içinde olmalı', path: ['end'] })
      .parse(req.query);
    const holidays = await sql<{ date: string; name: string }[]>`SELECT date, name FROM holidays`;
    const opts = {
      saturday: q.saturday === 'true',
      holidays: [...holidays],
      selectedWeekdays: q.weekdays ? q.weekdays.split(',').map(Number) : undefined,
    };
    const end = q.end ?? (q.days ? computeEndDate(q.start, q.days, opts) : q.start);
    const r = countWorkdays(q.start, end, opts);
    return { start: q.start, end, count: r.count, skippedHolidays: r.skippedHolidays };
  });

  app.get('/api/notifications', async (req) => {
    const user = requireUser(req);
    return sql`
      SELECT id, title, body, link, read_at AS "readAt", created_at AS "createdAt", telegram_status AS "telegramStatus"
      FROM notifications WHERE user_id = ${user.id} ORDER BY created_at DESC LIMIT 50`;
  });

  app.post('/api/notifications/:id/read', async (req) => {
    const user = requireUser(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    await sql`UPDATE notifications SET read_at = now() WHERE id = ${id} AND user_id = ${user.id}`;
    return { ok: true };
  });
}
