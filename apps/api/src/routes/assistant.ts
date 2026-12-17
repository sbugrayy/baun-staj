import { toIso } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { createEmbedder, createReranker } from '../assistant/embeddings.js';
import { knowledgeDir, loadKnowledgeFiles } from '../assistant/knowledge.js';
import { AssistantService, MAX_QUESTION } from '../assistant/service.js';
import { indexStatus } from '../assistant/store.js';
import { requireUser } from '../auth.js';
import { notFound } from '../lib/http.js';

declare module 'fastify' {
  interface FastifyInstance {
    assistant: AssistantService;
  }
}

const idParam = z.object({ id: z.string().uuid() });
const faqBody = z.object({ question: z.string().trim().min(5).max(500), answer: z.string().trim().min(2).max(4000) });

export async function assistantRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql } = deps;
  const kbDir = knowledgeDir(deps.cfg.KNOWLEDGE_DIR);
  const svc = new AssistantService({
    sql,
    llm: deps.llm,
    embedder: deps.embedder ?? createEmbedder(deps.cfg, deps.fetchImpl),
    reranker: deps.reranker !== undefined ? deps.reranker : createReranker(deps.cfg, deps.fetchImpl),
    checklist: deps.checklist,
    knowledgeDir: kbDir,
    hourlyLimit: deps.cfg.ASSISTANT_HOURLY_LIMIT,
    log: (m) => app.log.warn(m),
  });
  app.decorate('assistant', svc);
  const komisyon = (req: Parameters<typeof requireUser>[0]) => requireUser(req, 'komisyon');

  // --- Herkes: sohbet ---------------------------------------------------------
  app.get('/api/assistant/messages', async (req) => {
    const user = requireUser(req);
    return svc.history(user.id);
  });

  app.post('/api/assistant/ask', async (req) => {
    const user = requireUser(req);
    const { question } = z.object({ question: z.string().max(MAX_QUESTION * 2) }).parse(req.body);
    return svc.ask(user, question, toIso(deps.now()));
  });

  app.post('/api/assistant/messages/:id/feedback', async (req) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const { value } = z.object({ value: z.union([z.literal(1), z.literal(-1), z.literal(0)]) }).parse(req.body);
    const rows = await sql`
      UPDATE assistant_messages SET feedback = ${value === 0 ? null : value}
      WHERE id = ${id} AND user_id = ${user.id} AND role = 'assistant' RETURNING id`;
    if (!rows.length) throw notFound('Mesaj');
    return { ok: true };
  });

  app.post('/api/assistant/clear', async (req) => {
    const user = requireUser(req);
    await sql`UPDATE assistant_messages SET cleared_at = now() WHERE user_id = ${user.id} AND cleared_at IS NULL`;
    return { ok: true };
  });

  // --- Komisyon: bilgi tabanı yönetimi ---------------------------------------
  app.get('/api/admin/assistant', async (req) => {
    komisyon(req);
    const files = loadKnowledgeFiles(kbDir).files;
    const [stats] = await sql<{ questions: number; users: number; unanswered: number; negative: number; positive: number }[]>`
      SELECT count(*) FILTER (WHERE role = 'user')::int AS questions,
             count(DISTINCT user_id) FILTER (WHERE role = 'user')::int AS users,
             count(*) FILTER (WHERE role = 'assistant' AND (meta->>'unanswered')::boolean)::int AS unanswered,
             count(*) FILTER (WHERE feedback = -1)::int AS negative,
             count(*) FILTER (WHERE feedback = 1)::int AS positive
      FROM assistant_messages WHERE created_at > now() - interval '30 days'`;
    // Cevapsız kalan ya da "işe yaramadı" işaretlenen sorular; kim sorduğu gösterilmez.
    const review = await sql`
      SELECT a.id, a.question, a.content AS answer, a.created_at AS "createdAt",
             (a.meta->>'unanswered')::boolean AS unanswered, a.feedback,
             COALESCE(jsonb_array_length(a.meta->'unverifiedDates'), 0) > 0 AS "dateWarning"
      FROM (
        SELECT m.*, LAG(content) OVER (PARTITION BY user_id ORDER BY created_at) AS question,
               LAG(role) OVER (PARTITION BY user_id ORDER BY created_at) AS prev_role
        FROM assistant_messages m
      ) a
      WHERE a.role = 'assistant' AND a.prev_role = 'user'
        AND ((a.meta->>'unanswered')::boolean OR a.feedback = -1 OR COALESCE(jsonb_array_length(a.meta->'unverifiedDates'), 0) > 0)
      ORDER BY a.created_at DESC LIMIT 50`;
    const faqs = await sql`SELECT id, question, answer, updated_at AS "updatedAt" FROM kb_faq ORDER BY updated_at DESC`;
    const [chunkCount] = await sql<{ dosya: number; kontrol: number; sss: number }[]>`
      SELECT count(*) FILTER (WHERE source_kind = 'dosya')::int AS dosya,
             count(*) FILTER (WHERE source_kind = 'kontrol')::int AS kontrol,
             count(*) FILTER (WHERE source_kind = 'sss')::int AS sss
      FROM kb_chunks`;
    return {
      status: await indexStatus(sql),
      llm: { provider: deps.llm.name, model: deps.llm.textModel },
      files,
      chunks: chunkCount,
      stats,
      review,
      faqs,
    };
  });

  app.post('/api/admin/assistant/reindex', async (req) => {
    komisyon(req);
    return svc.reindex();
  });

  app.post('/api/admin/assistant/faq', async (req) => {
    const user = komisyon(req);
    const b = faqBody.parse(req.body);
    const [row] = await sql`INSERT INTO kb_faq (question, answer, created_by) VALUES (${b.question}, ${b.answer}, ${user.id}) RETURNING id`;
    const status = await svc.reindex();
    return { id: row!.id, status };
  });

  app.put('/api/admin/assistant/faq/:id', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const b = faqBody.parse(req.body);
    const rows = await sql`UPDATE kb_faq SET question = ${b.question}, answer = ${b.answer}, updated_at = now() WHERE id = ${id} RETURNING id`;
    if (!rows.length) throw notFound('SSS');
    return { ok: true, status: await svc.reindex() };
  });

  app.delete('/api/admin/assistant/faq/:id', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const rows = await sql`DELETE FROM kb_faq WHERE id = ${id} RETURNING id`;
    if (!rows.length) throw notFound('SSS');
    return { ok: true, status: await svc.reindex() };
  });
}
