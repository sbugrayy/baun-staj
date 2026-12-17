import { type IsoDate, metindekiTarihler, trDate } from '@baun-staj/shared';
import type { Checklist } from '../checklist/load.js';
import type { Sql } from '../db.js';
import { HttpError } from '../lib/http.js';
import type { ChatMessage, LlmProvider } from '../llm/types.js';
import type { Embedder, Reranker } from './embeddings.js';
import { tokens } from './embeddings.js';
import { assistantSystemPrompt, cleanAnswer, contextMessage } from './prompts.js';
import { allChunks, type IndexStatus, search, type SearchHit, syncIndex } from './store.js';
import { type Hesap, hesapla } from './tools.js';

export interface AssistantDeps {
  sql: Sql;
  llm: LlmProvider;
  embedder: Embedder;
  reranker: Reranker | null;
  checklist: Checklist;
  knowledgeDir?: string;
  hourlyLimit: number;
  log?: (msg: string) => void;
}

export interface SourceRef {
  n: number;
  title: string;
  heading: string;
  url: string | null;
  kind: string;
  excerpt: string;
}

export interface AssistantMeta {
  sources: SourceRef[];
  hesaplar: Hesap[];
  mode: 'llm' | 'yerel';
  model: string;
  /** Kaynaklarda ilgili bilgi bulunamadı (komisyonun "cevapsız sorular" listesine düşer). */
  unanswered: boolean;
  /** Cevapta hesaplarla ve kaynaklarla doğrulanamayan tarih(ler). */
  unverifiedDates: IsoDate[];
  error?: string;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: AssistantMeta | Record<string, never>;
  feedback: -1 | 1 | null;
  createdAt: string;
}

export const MAX_QUESTION = 1000;

export class AssistantService {
  private indexing: Promise<IndexStatus> | null = null;

  constructor(private readonly d: AssistantDeps) {}

  /** Aynı anda iki eşitleme çalışmasın. */
  reindex(): Promise<IndexStatus> {
    this.indexing ??= (async () => {
      try {
        return await syncIndex(this.d.sql, this.d.embedder, await allChunks(this.d.sql, this.d.checklist, this.d.knowledgeDir));
      } finally {
        this.indexing = null;
      }
    })();
    return this.indexing;
  }

  async history(userId: string, limit = 40): Promise<StoredMessage[]> {
    const rows = await this.d.sql<StoredMessage[]>`
      SELECT id, role, content, meta, feedback, created_at AS "createdAt" FROM (
        SELECT * FROM assistant_messages WHERE user_id = ${userId} AND cleared_at IS NULL
        ORDER BY created_at DESC LIMIT ${limit}) m
      ORDER BY created_at, role DESC`;
    return [...rows];
  }

  async ask(user: { id: string; role: string }, question: string, today: IsoDate): Promise<StoredMessage> {
    const q = question.replace(/\s+/g, ' ').trim();
    if (q.length < 2) throw new HttpError(400, 'Soru boş olamaz');
    if (q.length > MAX_QUESTION) throw new HttpError(400, `Soru en fazla ${MAX_QUESTION} karakter olabilir`);
    const { sql } = this.d;

    const [{ n }] = (await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM assistant_messages
      WHERE user_id = ${user.id} AND role = 'user' AND created_at > now() - interval '1 hour'`) as unknown as [{ n: number }];
    if (n >= this.d.hourlyLimit)
      throw new HttpError(429, `Saatte en fazla ${this.d.hourlyLimit} soru sorulabilir. Biraz sonra tekrar deneyin.`);

    // Son 3 saatteki konuşma (takip soruları için)
    const prev = [
      ...(await sql<{ role: 'user' | 'assistant'; content: string }[]>`
        SELECT role, content FROM (
          SELECT role, content, created_at FROM assistant_messages
          WHERE user_id = ${user.id} AND cleared_at IS NULL AND created_at > now() - interval '3 hours'
          ORDER BY created_at DESC LIMIT 6) m ORDER BY created_at`),
    ];

    await sql`INSERT INTO assistant_messages (user_id, role, content) VALUES (${user.id}, 'user', ${q})`;

    const { hesaplar, tarihler } = await hesapla(sql, q, today, user);

    // Kısa takip sorusunda ("peki Cumartesi dahilse?") önceki soruyla birlikte ara
    const lastUser = [...prev].reverse().find((m) => m.role === 'user')?.content;
    const followUp = tokens(q).length < 3 || /^(peki|ya |o zaman|ayr[ıi]ca|bunun|onun|bu durumda|cumartesi)/i.test(q);
    const searchQuery = followUp && lastUser ? `${lastUser} ${q}` : q;
    const found = await search(sql, this.d.embedder, this.d.reranker, searchQuery, { log: this.d.log });
    const hits = found.hits;
    const usefulHesap = hesaplar.some((h) => h.tur !== 'bugun');
    const unanswered = found.weak && !usefulHesap;

    let content: string;
    let mode: AssistantMeta['mode'] = 'llm';
    let error: string | undefined;
    if (this.d.llm.name === 'mock') {
      mode = 'yerel';
      content = extractiveAnswer(hits, hesaplar, unanswered);
    } else {
      const messages: ChatMessage[] = [
        { role: 'system', content: assistantSystemPrompt() },
        ...prev.map((m) => ({ role: m.role, content: m.content.slice(0, 1500) })),
        { role: 'user', content: `${contextMessage(hits, hesaplar)}\n\nSORU: ${q}` },
      ];
      try {
        content = cleanAnswer(await this.d.llm.chat(messages));
        if (!content) throw new Error('Model boş cevap döndürdü');
      } catch (err) {
        error = (err as Error).message.slice(0, 300);
        this.d.log?.(`Asistan LLM hatası: ${error}`);
        mode = 'yerel';
        content = `Yapay zekâ modeline şu an ulaşılamadı; ilgili bilgileri aşağıda doğrudan gösteriyorum.\n\n${extractiveAnswer(hits, hesaplar, unanswered)}`;
      }
    }

    // Cevaptaki tarihler hesaplarda, kaynaklarda ya da soruda geçmeli
    const allowed = new Set<IsoDate>([...tarihler, ...metindekiTarihler(q), ...hits.flatMap((h) => metindekiTarihler(h.content))]);
    const unverifiedDates = mode === 'llm' ? metindekiTarihler(content).filter((d) => !allowed.has(d)) : [];

    const meta: AssistantMeta = {
      sources: hits.map((h, i) => ({
        n: i + 1,
        title: h.sourceTitle,
        heading: h.heading,
        url: h.sourceUrl,
        kind: h.sourceKind,
        excerpt: h.content.slice(0, 400),
      })),
      hesaplar,
      mode,
      model: mode === 'llm' ? this.d.llm.textModel : 'yerel',
      unanswered,
      unverifiedDates,
      ...(error ? { error } : {}),
    };
    const [row] = await sql<StoredMessage[]>`
      INSERT INTO assistant_messages (user_id, role, content, meta)
      VALUES (${user.id}, 'assistant', ${content}, ${sql.json(meta as never)})
      RETURNING id, role, content, meta, feedback, created_at AS "createdAt"`;
    return row!;
  }
}

/** LLM olmadan: hesap sonuçları ve en ilgili kaynak parçaları. */
export function extractiveAnswer(hits: SearchHit[], hesaplar: Hesap[], unanswered: boolean): string {
  const parts: string[] = [];
  for (const h of hesaplar) {
    if (h.tur === 'bugun') continue;
    parts.push(`${h.baslik}:\n${[...h.satirlar.map((x) => `• ${x}`), ...h.uyarilar.map((u) => `• ⚠ ${u}`)].join('\n')}`);
  }
  if (unanswered) {
    parts.push('Bu konuda kaynaklarımda bilgi bulamadım. Sorunuzu bölüm staj komisyonuna iletebilirsiniz.');
  } else {
    // Hesap varsa cevap odur; kaynak metni yalnız hesap yokken gösterilir (kaynak düğmeleri yine görünür)
    const top = parts.length ? [] : hits.slice(0, 2);
    for (const [i, h] of top.entries()) {
      const text = h.content.length > 700 ? `${h.content.slice(0, 700).replace(/\s+\S*$/, '')}…` : h.content;
      parts.push(`${h.heading} [${i + 1}]:\n${text}`);
    }
  }
  return parts.join('\n\n');
}

export function formatDateList(ds: IsoDate[]): string {
  return ds.map(trDate).join(', ');
}
