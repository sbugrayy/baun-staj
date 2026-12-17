import type { Checklist } from '../checklist/load.js';
import type { Sql } from '../db.js';
import { cosine, type Embedder, type Reranker, tokens } from './embeddings.js';
import { checklistChunks, faqChunks, type FaqRow, type KbChunk, loadKnowledgeFiles } from './knowledge.js';

export interface IndexStatus {
  at: string;
  ok: boolean;
  message: string;
  model: string;
  chunks: number;
  embedded: number;
  vectorBackend: 'pgvector' | 'uygulama';
}

export interface SearchHit {
  key: string;
  sourceKind: string;
  sourceTitle: string;
  sourceUrl: string | null;
  heading: string;
  content: string;
  score: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** Hiçbir parça soruyla yeterince ilgili değil: cevapsız soru olarak işaretlenir. */
  weak: boolean;
  reranked: boolean;
}

let vectorBackendCache: 'pgvector' | 'uygulama' | null = null;

export async function vectorBackend(sql: Sql): Promise<'pgvector' | 'uygulama'> {
  if (vectorBackendCache) return vectorBackendCache;
  const [row] = await sql<{ udt: string }[]>`
    SELECT udt_name AS udt FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'kb_chunks' AND column_name = 'embedding'`;
  vectorBackendCache = row?.udt === 'vector' ? 'pgvector' : 'uygulama';
  return vectorBackendCache;
}

/** Testlerde şema yeniden kurulunca önbelleği temizlemek için. */
export function resetVectorBackendCache(): void {
  vectorBackendCache = null;
}

const toVectorLiteral = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x.toFixed(6) : '0')).join(',')}]`;

export async function allChunks(sql: Sql, checklist: Checklist, knowledgeDir?: string): Promise<KbChunk[]> {
  const faqs = await sql<FaqRow[]>`SELECT id, question, answer FROM kb_faq ORDER BY created_at`;
  return [...loadKnowledgeFiles(knowledgeDir).chunks, ...checklistChunks(checklist), ...faqChunks([...faqs])];
}

/**
 * Bilgi tabanını veritabanıyla eşitler: yeni/değişen parçaları yazar, kaldırılanları siler,
 * gömmesi olmayan ya da başka modelle gömülmüş parçaları yeniden gömer. Gömme başarısız olursa
 * metin araması yine çalışır; durum settings.assistant_index'e yazılır.
 */
export async function syncIndex(sql: Sql, embedder: Embedder, chunks: KbChunk[]): Promise<IndexStatus> {
  const backend = await vectorBackend(sql);
  const keys = chunks.map((c) => c.key);
  await sql.begin(async (tx) => {
    await tx`DELETE FROM kb_chunks WHERE NOT (key = ANY(${keys}))`;
    for (const c of chunks) {
      await tx`
        INSERT INTO kb_chunks (key, source_kind, source_id, source_title, source_url, heading, content, content_hash, search_text)
        VALUES (${c.key}, ${c.sourceKind}, ${c.sourceId}, ${c.sourceTitle}, ${c.sourceUrl}, ${c.heading}, ${c.content}, ${c.contentHash}, ${c.searchText})
        ON CONFLICT (key) DO UPDATE SET
          source_kind = EXCLUDED.source_kind, source_id = EXCLUDED.source_id, source_title = EXCLUDED.source_title,
          source_url = EXCLUDED.source_url, heading = EXCLUDED.heading, content = EXCLUDED.content,
          search_text = EXCLUDED.search_text, content_hash = EXCLUDED.content_hash, updated_at = now(),
          embedding = CASE WHEN kb_chunks.content_hash = EXCLUDED.content_hash THEN kb_chunks.embedding END,
          embedding_model = CASE WHEN kb_chunks.content_hash = EXCLUDED.content_hash THEN kb_chunks.embedding_model END`;
    }
  });

  const todo = await sql<{ key: string; heading: string; content: string; sourceTitle: string }[]>`
    SELECT key, heading, content, source_title AS "sourceTitle" FROM kb_chunks
    WHERE embedding IS NULL OR embedding_model IS DISTINCT FROM ${embedder.model} ORDER BY key`;
  let ok = true;
  let message = todo.length ? `${todo.length} parça gömüldü` : 'Bilgi tabanı güncel';
  let embedded = 0;
  try {
    const BATCH = 32;
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH);
      const vecs = await embedder.embed(
        batch.map((r) => `${r.sourceTitle} — ${r.heading}\n${r.content}`),
        'document',
      );
      for (let j = 0; j < batch.length; j++) {
        const v = vecs[j]!;
        if (backend === 'pgvector')
          await sql`UPDATE kb_chunks SET embedding = ${toVectorLiteral(v)}::vector, embedding_model = ${embedder.model} WHERE key = ${batch[j]!.key}`;
        else await sql`UPDATE kb_chunks SET embedding = ${v}::real[], embedding_model = ${embedder.model} WHERE key = ${batch[j]!.key}`;
        embedded++;
      }
    }
  } catch (err) {
    ok = false;
    message = `Gömme başarısız, yalnız metin araması çalışıyor: ${(err as Error).message}`.slice(0, 500);
  }
  const [{ n }] = (await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM kb_chunks`) as unknown as [{ n: number }];
  const status: IndexStatus = { at: new Date().toISOString(), ok, message, model: embedder.model, chunks: n, embedded, vectorBackend: backend };
  await sql`
    INSERT INTO settings (key, value) VALUES ('assistant_index', ${sql.json(status as never)})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  return status;
}

export async function indexStatus(sql: Sql): Promise<IndexStatus | null> {
  const [row] = await sql<{ value: IndexStatus }[]>`SELECT value FROM settings WHERE key = 'assistant_index'`;
  return row?.value ?? null;
}

const STOP = new Set(
  'acaba ama ancak bana bazi ben benim beni bir biri bu buna bunu da daha de diye eger en gibi hangi hem hep icin ile ise kac kadar ki mi mu ne neden nasil nedir o olan olarak olur oluyor sen siz su ve veya ya yani yoksa zaman merhaba lutfen tesekkur'.split(
    ' ',
  ),
);

/** Soru, ek alan kelimelerden oluşan yardımcı fiillerle başlıyorsa terim sayılmaz ("yapmalıyım", "gerekiyor"). */
const STOP_PREFIX = ['yapma', 'yapar', 'yapil', 'olmal', 'oluyo', 'gerek', 'istiy', 'acaba', 'merha', 'sayin', 'hocam'];

/** Sorudaki arama terimleri: ek almış Türkçe kelimeler için ilk 5 harf önek araması. */
export function queryTerms(question: string): string[] {
  return [
    ...new Set(
      tokens(question)
        .filter((w) => !STOP.has(w) && !/^\d+$/.test(w) && !STOP_PREFIX.some((p) => w.startsWith(p)))
        .map((w) => (w.length >= 6 ? `${w.slice(0, 5)}:*` : w)),
    ),
  ].slice(0, 16);
}

export function tsQueryFor(question: string): string | null {
  const t = queryTerms(question);
  return t.length ? t.join(' | ') : null;
}

interface Row {
  key: string;
  sourceKind: string;
  sourceTitle: string;
  sourceUrl: string | null;
  heading: string;
  content: string;
}

/**
 * Melez arama: metin (tsvector) + vektör sonuçları sıra birleştirmesiyle (RRF) karıştırılır,
 * varsa yeniden sıralama modeliyle son sıra verilir.
 */
export async function search(
  sql: Sql,
  embedder: Embedder,
  reranker: Reranker | null,
  question: string,
  opts: { limit?: number; candidates?: number; log?: (msg: string) => void } = {},
): Promise<SearchResult> {
  const limit = opts.limit ?? 5;
  const cand = opts.candidates ?? 12;
  const cols = sql`key, source_kind AS "sourceKind", source_title AS "sourceTitle", source_url AS "sourceUrl", heading, content`;

  // Metin araması: her terim, geçtiği parça sayısına göre ağırlıklandırılır (IDF); nadir terim
  // ("hastalık", "sicil") sık terimden ("staj") daha çok puan getirir.
  const terms = queryTerms(question);
  const textRows: (Row & { idf: number })[] = terms.length
    ? [
        ...(await sql<(Row & { idf: number })[]>`
          WITH n AS (SELECT count(*)::float AS n FROM kb_chunks),
          t AS (SELECT to_tsquery('simple', x) AS q FROM unnest(${terms}::text[]) x),
          df AS (SELECT q, (SELECT count(*) FROM kb_chunks WHERE tsv @@ t.q)::float AS df FROM t)
          SELECT ${cols}, sum(ln((n.n + 1) / (df.df + 0.5)))::float AS idf
          FROM kb_chunks, df, n
          WHERE df.df > 0 AND tsv @@ df.q
          GROUP BY key, n.n ORDER BY idf DESC, key LIMIT ${cand}`),
      ]
    : [];

  let vecRows: (Row & { sim: number })[] = [];
  try {
    const [qv] = await embedder.embed([question], 'query');
    if (qv) {
      if ((await vectorBackend(sql)) === 'pgvector') {
        vecRows = [
          ...(await sql<(Row & { sim: number })[]>`
            SELECT ${cols}, 1 - (embedding <=> ${toVectorLiteral(qv)}::vector) AS sim FROM kb_chunks
            WHERE embedding_model = ${embedder.model} ORDER BY embedding <=> ${toVectorLiteral(qv)}::vector LIMIT ${cand}`),
        ];
      } else {
        const all = await sql<(Row & { embedding: number[] })[]>`
          SELECT ${cols}, embedding FROM kb_chunks WHERE embedding_model = ${embedder.model}`;
        vecRows = all
          .map(({ embedding, ...r }) => ({ ...r, sim: cosine(embedding.map(Number), qv) }))
          .sort((a, b) => b.sim - a.sim)
          .slice(0, cand);
      }
    }
  } catch (err) {
    opts.log?.(`Vektör araması yapılamadı: ${(err as Error).message}`);
  }

  const K = 60;
  const merged = new Map<string, { row: Row; rrf: number; sim: number; text: boolean }>();
  // Yalnız çok yaygın terimlerle eşleşen parça "ilgili" sayılmaz
  textRows.forEach((r, i) => merged.set(r.key, { row: r, rrf: 1 / (K + i), sim: 0, text: r.idf >= 2 }));
  vecRows.forEach((r, i) => {
    const e = merged.get(r.key);
    if (e) {
      e.rrf += 1 / (K + i);
      e.sim = r.sim;
    } else merged.set(r.key, { row: r, rrf: 1 / (K + i), sim: r.sim, text: false });
  });
  let ranked = [...merged.values()].sort((a, b) => b.rrf - a.rrf).slice(0, cand);
  if (!ranked.length) return { hits: [], weak: true, reranked: false };

  const bestSim = Math.max(...ranked.map((r) => r.sim));
  const anyText = ranked.some((r) => r.text);
  let weak = !anyText && bestSim < 0.3;
  let reranked = false;
  let scores = ranked.map((r) => r.rrf);
  if (reranker) {
    try {
      const s = await reranker.rerank(
        question,
        ranked.map((r) => `${r.row.heading}\n${r.row.content}`),
      );
      const order = ranked.map((r, i) => ({ r, s: s[i]! })).sort((a, b) => b.s - a.s);
      ranked = order.map((o) => o.r);
      scores = order.map((o) => o.s);
      reranked = true;
      weak = (scores[0] ?? 0) < 0.05;
    } catch (err) {
      opts.log?.(`Yeniden sıralama yapılamadı: ${(err as Error).message}`);
    }
  }

  return {
    hits: ranked.slice(0, limit).map((r, i) => ({ ...r.row, score: Number(scores[i]!.toFixed(4)) })),
    weak,
    reranked,
  };
}
