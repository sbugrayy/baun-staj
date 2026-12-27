import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { registerAuth } from './auth.js';
import type { Checklist } from './checklist/load.js';
import { CheckQueue } from './checklist/queue.js';
import type { Config } from './config.js';
import type { Sql } from './db.js';
import { HttpError } from './lib/http.js';
import type { LlmProvider } from './llm/types.js';
import { createMailer, type Mailer } from './mail/mailer.js';
import type { Embedder, Reranker } from './assistant/embeddings.js';
import { adminRoutes } from './routes/admin.js';
import { applicationRoutes } from './routes/applications.js';
import { assistantRoutes } from './routes/assistant.js';
import { bureauRoutes } from './routes/bureau.js';
import { calendarRoutes } from './routes/calendar.js';
import { ReviewQueue } from './logbook/queue.js';
import { logbookRoutes } from './routes/logbooks.js';
import { metaRoutes } from './routes/meta.js';
import { exportRoutes } from './routes/exports.js';
import { sampleTemplateRoutes } from './routes/sample-templates.js';
import { telegramRoutes } from './routes/telegram.js';
import { createSheetsClient, type SheetsClient } from './sheets/client.js';
import { createTelegramClient, type TelegramClient } from './telegram/client.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Başvuru ön kontrolü kuyruğu (arka plan işleri). */
    checks: CheckQueue;
    /** Staj defteri ve sicil fişi incelemesi kuyruğu. */
    reviews: ReviewQueue;
  }
}

export interface AppDeps {
  cfg: Config;
  sql: Sql;
  llm: LlmProvider;
  checklist: Checklist;
  now: () => Date;
  /** Dış istekler (takvim sayfası); testlerde sahtesi verilir. */
  fetchImpl?: typeof fetch;
  /** E-posta gönderici; verilmezse SMTP ayarına göre seçilir (testlerde sahtesi). */
  mailer?: Mailer;
  /** Telegram istemcisi; verilmezse TELEGRAM_BOT_TOKEN'a göre seçilir (testlerde sahtesi). */
  telegram?: TelegramClient;
  /** Sohbet asistanının gömme ve yeniden sıralama modelleri; verilmezse ayara göre seçilir. */
  embedder?: Embedder;
  reranker?: Reranker | null;
  /** Google Sheets istemcisi; verilmezse GOOGLE_* ayarlarına göre seçilir (testlerde sahtesi). */
  sheets?: SheetsClient;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  deps.telegram ??= createTelegramClient(deps.cfg);
  deps.sheets ??= createSheetsClient(deps.cfg);
  const app = Fastify({
    logger: deps.cfg.NODE_ENV === 'test' ? false : { level: 'info' },
    bodyLimit: 1024 * 1024,
    // API yalnız öndeki Caddy (geliştirmede Vite) üzerinden erişilir: istemci IP'si ve HTTPS bilgisi ondan alınır
    trustProxy: (_address, hop) => hop < 1,
  });

  deps.mailer ??= createMailer(deps.cfg, (m) => app.log.info(m));

  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: deps.cfg.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

  // API yanıtları önbelleklenmez (durum her an değişebilir: ör. arka planda biten ön kontrol)
  app.addHook('onSend', async (_req, reply, payload) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'Geçersiz veri', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message, details: err.details });
    // Yazılırken kaydın bağlı olduğu başvuru silinmiş (yabancı anahtar)
    if ((err as { code?: string }).code === '23503') return reply.code(409).send({ error: 'Bu kayıt az önce silindi; sayfayı yenileyin' });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      // Fastify'ın kendi hataları (bozuk JSON, çok büyük gövde vb.) İngilizcedir
      const message = status === 413 ? 'Gönderilen veri çok büyük' : status === 415 ? 'İstek biçimi desteklenmiyor' : 'İstek okunamadı';
      return reply.code(status).send({ error: message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'Beklenmeyen bir hata oluştu' });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'İstenen adres bulunamadı' }));

  const { sql, llm, checklist, now } = deps;
  const queueOptions = { timeoutMs: deps.cfg.CHECK_JOB_TIMEOUT_MS, concurrency: deps.cfg.CHECK_CONCURRENCY, log: app.log };
  const checks = new CheckQueue({ sql, llm, checklist, now, ...queueOptions });
  const reviews = new ReviewQueue({ sql, llm, now, log: (msg, err) => app.log.warn({ err }, msg) }, queueOptions);
  app.decorate('checks', checks);
  app.decorate('reviews', reviews);
  app.addHook('onClose', async () => {
    await Promise.all([checks.stop(), reviews.stop()]);
  });

  await registerAuth(app, deps);
  await metaRoutes(app, deps);
  await applicationRoutes(app, deps);
  await calendarRoutes(app, deps);
  await bureauRoutes(app, deps);
  await telegramRoutes(app, deps);
  await logbookRoutes(app, deps);
  await assistantRoutes(app, deps);
  await exportRoutes(app, deps);
  await sampleTemplateRoutes(app, deps);
  await adminRoutes(app, deps);
  return app;
}
