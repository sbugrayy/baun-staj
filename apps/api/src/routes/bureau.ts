import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';
import { HttpError, notFound } from '../lib/http.js';
import { storedFileStream } from '../lib/files.js';
import {
  type BureauDeps,
  bureauRecipient,
  createDispatch,
  getDispatch,
  listDispatches,
  listPending,
  previewWorkbook,
  retryDispatch,
} from '../mail/bureau.js';
import { createMailer } from '../mail/mailer.js';
import { uploadSignedEk1 } from '../mail/signed-ek1.js';

const idParam = z.object({ id: z.string().uuid() });
const idsSchema = z.object({ applicationIds: z.array(z.string().uuid()).min(1).max(200).optional() });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Komisyon onayından sonra staj bürosuna toplu gönderim. */
export async function bureauRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const mailer = deps.mailer ?? createMailer(cfg, (m) => app.log.info(m));
  const bd: BureauDeps = { sql, cfg, mailer, now: deps.now, log: (msg, err) => app.log.error({ err }, msg) };

  app.get('/api/bureau/pending', async (req) => {
    requireUser(req, 'komisyon');
    const rows = await listPending(sql);
    let recipient: string | null = null;
    try {
      recipient = await bureauRecipient(sql, cfg);
    } catch {
      /* adres yoksa ekranda uyarı gösterilir */
    }
    return {
      recipient,
      cc: cfg.STAJ_BUROSU_CC ?? null,
      transport: mailer.kind,
      applications: rows.map((r) => ({
        id: r.id,
        fullName: r.form.fullName,
        studentNo: r.form.studentNo,
        internshipNo: r.form.internshipNo,
        internshipType: r.form.internshipType,
        startDate: r.form.startDate,
        endDate: r.form.endDate,
        declaredDays: r.form.declaredDays,
        companyName: r.form.companyName,
        insisted: r.insisted,
        approvedAt: r.approvedAt,
        hasEk1: !!r.ek1Path,
        hasEk3: !!r.ek3Path,
      })),
    };
  });

  app.get('/api/bureau/preview.xlsx', async (req, reply) => {
    requireUser(req, 'komisyon');
    const { ids } = z.object({ ids: z.string().optional() }).parse(req.query);
    const list = ids ? z.array(z.string().uuid()).parse(ids.split(',')) : undefined;
    const { name, xlsx } = await previewWorkbook(bd, list);
    reply.header('content-type', XLSX);
    reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.send(xlsx);
  });

  app.get('/api/bureau/dispatches', async (req) => {
    requireUser(req, 'komisyon', 'staj_burosu');
    return listDispatches(sql);
  });

  app.post('/api/bureau/dispatches', async (req, reply) => {
    const user = requireUser(req, 'komisyon');
    const { applicationIds } = idsSchema.parse(req.body ?? {});
    const d = await createDispatch(bd, user.id, applicationIds);
    reply.code(201);
    return d;
  });

  app.get('/api/bureau/dispatches/:id', async (req) => {
    requireUser(req, 'komisyon', 'staj_burosu');
    const { id } = idParam.parse(req.params);
    return getDispatch(sql, id);
  });

  app.post('/api/bureau/dispatches/:id/retry', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { id } = idParam.parse(req.params);
    return retryDispatch(bd, id, user.id);
  });

  // Staj bürosunun/komisyonun imzalı EK-1'i yüklemesi (öğrenciye bildirim + e-posta)
  app.post('/api/applications/:id/signed-ek1', async (req, reply) => {
    const user = requireUser(req, 'komisyon', 'staj_burosu');
    const { id } = idParam.parse(req.params);
    const file = await req.file();
    if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
    const buf = await file.toBuffer();
    const result = await uploadSignedEk1(bd, { applicationId: id, actorId: user.id, buf, filename: file.filename });
    reply.code(201);
    return result;
  });

  app.get('/api/bureau/dispatches/:id/:file', async (req, reply) => {
    const user = requireUser(req, 'komisyon', 'staj_burosu');
    const { id, file } = z.object({ id: z.string().uuid(), file: z.enum(['excel', 'eml']) }).parse(req.params);
    // .eml yalnız SMTP yokken kaydedilen kopyadır; komisyona açık
    if (file === 'eml' && user.role !== 'komisyon') throw notFound('Dosya');
    const [d] = await sql<{ excelPath: string | null; emlPath: string | null }[]>`
      SELECT excel_path AS "excelPath", eml_path AS "emlPath" FROM bureau_dispatches WHERE id = ${id}`;
    const p = file === 'excel' ? d?.excelPath : d?.emlPath;
    if (!p) throw notFound('Dosya');
    const stream = await storedFileStream(p, file === 'excel' ? 'Excel' : 'E-posta');
    reply.header('content-type', file === 'excel' ? XLSX : 'message/rfc822');
    reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(p))}`);
    return reply.send(stream);
  });
}
