import { foldTr } from '@baun-staj/shared';
import type { Config } from '../config.js';

/** Metni vektöre çeviren model. Aynı tablo yalnız tek modelin vektörlerini tutar. */
export interface Embedder {
  readonly model: string;
  embed(texts: string[], kind: 'query' | 'document'): Promise<number[][]>;
}

/** Sorguya göre belgeleri yeniden sıralayan model; puanları belgelerle aynı sırada döndürür. */
export interface Reranker {
  readonly model: string;
  rerank(query: string, documents: string[]): Promise<number[]>;
}

const HASH_DIM = 512;

/**
 * API anahtarı yokken kullanılan yerel gömme: Türkçe karakterleri sadeleştirilmiş metnin
 * karakter üçlüleri ve kelimeleri sabit boyutlu bir vektöre karıştırılır (feature hashing).
 * Anlamsal değildir ama "başvurumu"/"başvuru" gibi ek almış kelimeleri yakalar.
 */
export class HashEmbedder implements Embedder {
  readonly model = `yerel-hash-${HASH_DIM}`;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => hashVector(t));
  }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function tokens(text: string): string[] {
  return foldTr(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w.length > 1);
}

function hashVector(text: string): number[] {
  const v = new Array<number>(HASH_DIM).fill(0);
  for (const w of tokens(text)) {
    v[fnv1a(`w:${w.slice(0, 6)}`) % HASH_DIM]! += 1.5;
    const p = ` ${w} `;
    for (let i = 0; i + 3 <= p.length; i++) {
      const h = fnv1a(p.slice(i, i + 3));
      v[h % HASH_DIM]! += h & 1 ? 1 : -1;
    }
  }
  return normalize(v);
}

export function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return dot / (Math.sqrt(na * nb) || 1);
}

interface HttpOpts {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

async function postJson(opts: HttpOpts, path: string, body: unknown): Promise<unknown> {
  const res = await (opts.fetchImpl ?? fetch)(`${opts.baseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(opts.timeoutMs),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${path} isteği başarısız: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * OpenAI uyumlu /embeddings. Qwen3-Embedding sorgu tarafında görev talimatı ister;
 * belgeler talimatsız gömülür (model kartındaki kullanım).
 */
export class OpenAiEmbedder implements Embedder {
  constructor(
    readonly model: string,
    private readonly opts: HttpOpts,
    private readonly batchSize = 32,
  ) {}

  async embed(texts: string[], kind: 'query' | 'document'): Promise<number[][]> {
    const input = kind === 'query' && /qwen3-embedding/i.test(this.model)
      ? texts.map((t) => `Instruct: Bir üniversite öğrencisinin staj sorusuna cevap veren yönerge ve SSS bölümlerini bul\nQuery: ${t}`)
      : texts;
    const out: number[][] = [];
    for (let i = 0; i < input.length; i += this.batchSize) {
      const data = (await postJson(this.opts, '/embeddings', { model: this.model, input: input.slice(i, i + this.batchSize) })) as {
        data?: { index?: number; embedding?: number[] }[];
      };
      const rows = [...(data.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (rows.length !== Math.min(this.batchSize, input.length - i) || rows.some((r) => !Array.isArray(r.embedding)))
        throw new Error('Gömme yanıtı beklenen biçimde değil');
      out.push(...rows.map((r) => normalize(r.embedding!)));
    }
    return out;
  }
}

/** vLLM / Jina / Cohere biçimindeki /rerank: { results: [{ index, relevance_score }] }. */
export class OpenAiReranker implements Reranker {
  constructor(
    readonly model: string,
    private readonly opts: HttpOpts,
  ) {}

  async rerank(query: string, documents: string[]): Promise<number[]> {
    if (!documents.length) return [];
    const data = (await postJson(this.opts, '/rerank', { model: this.model, query, documents, top_n: documents.length })) as {
      results?: { index: number; relevance_score?: number; score?: number }[];
    };
    const scores = new Array<number>(documents.length).fill(-Infinity);
    for (const r of data.results ?? []) {
      const s = r.relevance_score ?? r.score;
      if (typeof r.index === 'number' && typeof s === 'number') scores[r.index] = s;
    }
    if (scores.every((s) => s === -Infinity)) throw new Error('Yeniden sıralama yanıtı boş');
    return scores;
  }
}

export function createEmbedder(cfg: Config, fetchImpl?: typeof fetch): Embedder {
  if (cfg.LLM_PROVIDER === 'openai' && cfg.LLM_API_KEY && cfg.LLM_EMBEDDING_MODEL !== 'none')
    return new OpenAiEmbedder(cfg.LLM_EMBEDDING_MODEL, { baseUrl: cfg.LLM_BASE_URL, apiKey: cfg.LLM_API_KEY, timeoutMs: cfg.LLM_TIMEOUT_MS, fetchImpl });
  return new HashEmbedder();
}

export function createReranker(cfg: Config, fetchImpl?: typeof fetch): Reranker | null {
  if (cfg.LLM_PROVIDER === 'openai' && cfg.LLM_API_KEY && cfg.LLM_RERANK_MODEL !== 'none')
    return new OpenAiReranker(cfg.LLM_RERANK_MODEL, { baseUrl: cfg.LLM_BASE_URL, apiKey: cfg.LLM_API_KEY, timeoutMs: 30_000, fetchImpl });
  return null;
}
