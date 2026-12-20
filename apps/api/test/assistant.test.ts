import { computeEndDate, DEFAULT_HOLIDAYS } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HashEmbedder, OpenAiEmbedder, OpenAiReranker } from '../src/assistant/embeddings.js';
import { chunkMarkdown } from '../src/assistant/knowledge.js';
import { resetVectorBackendCache, search, tsQueryFor } from '../src/assistant/store.js';
import { recompute } from '../src/calendar/service.js';
import { loadChecklist } from '../src/checklist/load.js';
import type { Sql } from '../src/db.js';
import { MockProvider } from '../src/llm/mock.js';
import type { ChatMessage, LlmProvider } from '../src/llm/types.js';
import { login, setup } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';
const TODAY = '2026-12-17';

interface Msg {
  id: string;
  role: string;
  content: string;
  meta: {
    sources: { title: string; heading: string }[];
    hesaplar: { tur: string; satirlar: string[]; uyarilar: string[] }[];
    mode: string;
    unanswered: boolean;
    unverifiedDates: string[];
  };
}

describe('bilgi tabanı parçalama', () => {
  it('front matter ve ## başlıklarına göre böler', () => {
    const c = chunkMarkdown('x.md', '---\nbaslik: Deneme\nkaynak: https://ornek\n---\n# Başlık\n\n## Bir\nBirinci bölüm metni.\n\n## İki\nİkinci.\n');
    expect(c.map((x) => x.heading)).toEqual(['Bir', 'İki']);
    expect(c[0]!.sourceTitle).toBe('Deneme');
    expect(c[0]!.sourceUrl).toBe('https://ornek');
    expect(c[0]!.searchText).toContain('birinci bolum');
  });

  it('tsquery Türkçe ekleri için önek kullanır', () => {
    expect(tsQueryFor('Başvurumu ne zaman yapmalıyım? Sicil')).toBe('basvu:* | sicil');
  });
});

describe('sohbet asistanı (yerel mod)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let student: string;
  let commission: string;

  beforeAll(async () => {
    resetVectorBackendCache();
    ({ app, sql } = await setup({ today: TODAY, env: { ASSISTANT_HOURLY_LIMIT: '15' } }));
    await recompute(sql, TODAY);
    const status = await app.assistant.reindex();
    expect(status.ok).toBe(true);
    student = await login(app, STUDENT);
    commission = await login(app, COMMISSION);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  const ask = async (question: string, cookie = student) => {
    const res = await app.inject({ method: 'POST', url: '/api/assistant/ask', headers: { cookie }, payload: { question } });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as Msg;
  };

  it('bilgi tabanını indeksler (pgvector varsa onunla)', async () => {
    const [r] = await sql<{ n: number; e: number }[]>`SELECT count(*)::int AS n, count(embedding)::int AS e FROM kb_chunks`;
    expect(r!.n).toBeGreaterThan(60); // 5 dosya + kontrol maddeleri
    expect(r!.e).toBe(r!.n);
    const res = await app.inject({ method: 'GET', url: '/api/admin/assistant', headers: { cookie: commission } });
    // pgvector kurulu ortamda veritabanında, değilse uygulamada aranır
    const [ext] = await sql`SELECT count(*)::int AS n FROM pg_available_extensions WHERE name = 'vector'`;
    expect(res.json().status.vectorBackend).toBe(ext!.n ? 'pgvector' : 'uygulama');
    expect(res.json().chunks.kontrol).toBe(loadChecklist().items.length);
  });

  it('bitiş tarihini LLM değil iş günü fonksiyonu hesaplar; tatil düşülür, Pazartesi uyarısı verir', async () => {
    const m = await ask("6 Temmuz 2027'de başlarsam 20 iş günü ne zaman biter?");
    const expected = computeEndDate('2027-07-06', 20, { saturday: false, holidays: DEFAULT_HOLIDAYS });
    expect(expected).toBe('2027-08-03');
    const bitis = m.meta.hesaplar.find((h) => h.tur === 'bitis')!;
    expect(bitis.satirlar.join(' ')).toContain('03.08.2027');
    expect(bitis.satirlar.join(' ')).toContain('Demokrasi ve Millî Birlik Günü');
    expect(bitis.uyarilar.join(' ')).toMatch(/Pazartesi başlamalıdır/);
    expect(m.meta.mode).toBe('yerel');
    expect(m.content).toContain('03.08.2027');
  });

  it('Cumartesi dahil ve iki tarih arası iş günü', async () => {
    const m = await ask('05.07.2027 ile 30.07.2027 arası cumartesi dahil kaç iş günü eder?');
    const sure = m.meta.hesaplar.find((h) => h.tur === 'sure')!;
    // 3 tam hafta × 6 + son hafta 5 (31 Temmuz dışarıda) = 23, 15 Temmuz düşer → 22
    expect(sure.satirlar[0]).toContain('22 iş günü');
    expect(sure.uyarilar.join(' ')).toMatch(/en fazla 20/);
  });

  it('başvuru penceresi komisyon onaylamadan gösterilmez, onaydan sonra gösterilir', async () => {
    let m = await ask('Yaz stajı başvurusu ne zaman?');
    let p = m.meta.hesaplar.find((h) => h.tur === 'pencere')!;
    expect(p.uyarilar.join(' ')).toMatch(/henüz staj komisyonunca onaylanmadı/);

    const res = await app.inject({ method: 'POST', url: '/api/admin/calendar/2026-2027/approve', headers: { cookie: commission } });
    expect(res.statusCode, res.body).toBe(200);
    m = await ask('Yaz stajı başvurusu ne zaman?');
    p = m.meta.hesaplar.find((h) => h.tur === 'pencere')!;
    expect(p.uyarilar).toEqual([]);
    expect(p.satirlar.join(' ')).toContain('01.06.2027 (Salı) – 03.07.2027 (Cumartesi)');
    expect(p.satirlar.join(' ')).toMatch(/henüz açılmadı/);
  });

  it('kural sorusunu doğru kaynaktan bulur (arife)', async () => {
    const m = await ask('Arife günü yarım gün mü sayılıyor?');
    expect(m.meta.sources.length).toBeGreaterThan(0);
    expect(m.meta.sources.slice(0, 3).map((s) => s.heading).join(' | ')).toMatch(/Arife|İş günü nasıl sayılır|Resmi tatil/);
    expect(m.meta.unanswered).toBe(false);
  });

  it('ilgisiz soru cevapsız işaretlenir ve komisyon listesinde görünür', async () => {
    const m = await ask('Kuantum kromodinamiği gluon xyzzy');
    expect(m.meta.unanswered).toBe(true);
    const res = await app.inject({ method: 'GET', url: '/api/admin/assistant', headers: { cookie: commission } });
    const body = res.json();
    expect(body.review.some((r: { question: string }) => r.question.includes('xyzzy'))).toBe(true);
    expect(JSON.stringify(body.review)).not.toContain('Ayşe');
  });

  it('defter son teslimini komisyonun ayarından hesaplar; evrak süresi ön kontrolle aynı (20 gün)', async () => {
    let m = await ask('Staj defterimi en geç ne zaman teslim etmeliyim?');
    const d = m.meta.hesaplar.find((h) => h.tur === 'defter')!;
    expect(d.satirlar.join(' ')).toContain('ilk 31 Ekim');
    expect(m.content).toContain('31 Ekim');

    m = await ask('14.08.2026 tarihinde biten stajın defteri ne zamana kadar yüklenir?');
    expect(m.meta.hesaplar.find((h) => h.tur === 'defter')!.satirlar.join(' ')).toContain('31.10.2026');
    expect(m.meta.hesaplar.some((h) => h.tur === 'bitis')).toBe(false);

    m = await ask("6 Temmuz 2027'de başlarsam 20 iş günü ne zaman biter?");
    const bitis = m.meta.hesaplar.find((h) => h.tur === 'bitis')!.satirlar.join(' ');
    expect(bitis).toContain('16.06.2027');
    expect(bitis).toContain('20 gün önce');
  });

  it('öğrenci kendi başvurularını sorabilir', async () => {
    const m = await ask('Başvurum ne durumda?');
    expect(m.meta.hesaplar.some((h) => h.tur === 'basvurularim')).toBe(true);
  });

  it('komisyonun eklediği SSS aranabilir olur; öğrenci yönetim uçlarına erişemez', async () => {
    const forb = await app.inject({ method: 'GET', url: '/api/admin/assistant', headers: { cookie: student } });
    expect(forb.statusCode).toBe(403);
    const add = await app.inject({
      method: 'POST',
      url: '/api/admin/assistant/faq',
      headers: { cookie: commission },
      payload: { question: 'Staj sırasında hastalanırsam ne olur?', answer: 'Rapor alınan günler staja sayılmaz; eksik günler stajın sonuna eklenir ve komisyona bildirilir.' },
    });
    expect(add.statusCode, add.body).toBe(200);
    const m = await ask('Stajda hastalanırsam ne yapmalıyım, rapor alırsam?');
    expect(m.meta.sources[0]!.title).toBe('Komisyonun eklediği SSS');
  });

  it('geri bildirim, geçmiş ve temizleme', async () => {
    const hist = await app.inject({ method: 'GET', url: '/api/assistant/messages', headers: { cookie: student } });
    const msgs = hist.json() as Msg[];
    expect(msgs[0]!.role).toBe('user');
    const last = msgs.at(-1)!;
    const fb = await app.inject({ method: 'POST', url: `/api/assistant/messages/${last.id}/feedback`, headers: { cookie: student }, payload: { value: -1 } });
    expect(fb.statusCode).toBe(200);
    // Başkasının mesajına geri bildirim verilemez
    const other = await app.inject({ method: 'POST', url: `/api/assistant/messages/${last.id}/feedback`, headers: { cookie: commission }, payload: { value: 1 } });
    expect(other.statusCode).toBe(404);
    await app.inject({ method: 'POST', url: '/api/assistant/clear', headers: { cookie: student } });
    const after = await app.inject({ method: 'GET', url: '/api/assistant/messages', headers: { cookie: student } });
    expect(after.json()).toEqual([]);
  });

  it('saatlik soru sınırı', async () => {
    // Bu kullanıcı önceki testlerde 11 soru sordu; sınır 15
    for (let i = 0; i < 4; i++) await ask(`Staj defteri kaç sayfa olmalı ${i}?`);
    const res = await app.inject({ method: 'POST', url: '/api/assistant/ask', headers: { cookie: student }, payload: { question: 'bir soru daha' } });
    expect(res.statusCode).toBe(429);
  });

  it('pgvector yoksa gömmeler real[] olarak saklanır ve arama uygulamada yapılır', async () => {
    await sql`ALTER TABLE kb_chunks DROP COLUMN embedding`;
    await sql`ALTER TABLE kb_chunks ADD COLUMN embedding real[]`;
    await sql`UPDATE kb_chunks SET embedding_model = NULL`;
    resetVectorBackendCache();
    const st = await app.assistant.reindex();
    expect(st.vectorBackend).toBe('uygulama');
    expect(st.ok).toBe(true);
    const r = await search(sql, new HashEmbedder(), null, 'sicil fişini kim doldurur');
    expect(r.hits[0]!.heading).toMatch(/sicil/i);
    resetVectorBackendCache();
  });
});

/** Sohbet modeline giden mesajları kaydeden, uydurma tarih de yazan sahte LLM. */
class FakeChatLlm extends MockProvider implements LlmProvider {
  override readonly name = 'fake' as 'mock';
  override readonly textModel = 'fake-gemma' as 'mock';
  calls: ChatMessage[][] = [];
  override async chat(messages: ChatMessage[]): Promise<string> {
    this.calls.push(messages);
    return '<think>hesaplıyorum</think>Stajınız 03.08.2027 tarihinde biter [1]. Ayrıca 12.08.2027 de olabilir.';
  }
}

describe('sohbet asistanı (LLM modu)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const llm = new FakeChatLlm();

  beforeAll(async () => {
    resetVectorBackendCache();
    ({ app, sql } = await setup({ today: TODAY, llm }));
    await app.assistant.reindex();
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('hesapları ve kaynakları bağlama koyar, doğrulanamayan tarihi işaretler', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/assistant/ask', headers: { cookie }, payload: { question: '6 Temmuz 2027 başlarsam ne zaman biter?' } });
    const m = res.json() as Msg;
    expect(m.meta.mode).toBe('llm');
    expect(m.content).not.toContain('<think>');
    expect(m.meta.unverifiedDates).toEqual(['2027-08-12']);
    const sent = llm.calls[0]!;
    expect(sent[0]!.content).toMatch(/Tarih hesabı yapma/);
    const ctx = sent.at(-1)!.content;
    expect(ctx).toContain('HESAPLAR');
    expect(ctx).toContain('03.08.2027');
    expect(ctx).toContain('KAYNAKLAR');
  });

  it('LLM hata verirse yerel cevaba düşer', async () => {
    llm.chat = async () => {
      throw new Error('HTTP 503');
    };
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/assistant/ask', headers: { cookie }, payload: { question: 'Sicil fişini kim doldurur?' } });
    const m = res.json() as Msg & { meta: { error?: string } };
    expect(m.meta.mode).toBe('yerel');
    expect(m.meta.error).toContain('503');
    expect(m.content).toMatch(/ulaşılamadı/);
  });
});

describe('Evren gömme ve yeniden sıralama istemcileri', () => {
  it('/embeddings: Qwen3 sorgusuna talimat ekler, sırayı index ile korur', async () => {
    const bodies: { input: string[] }[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      return new Response(JSON.stringify({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: [i + 1, 0] })).reverse() }));
    }) as unknown as typeof fetch;
    const e = new OpenAiEmbedder('qwen3-embedding-8b', { baseUrl: 'https://x/v1', apiKey: 'k', timeoutMs: 1000, fetchImpl });
    const v = await e.embed(['a', 'b'], 'query');
    expect(v[0]).toEqual([1, 0]);
    expect(bodies[0]!.input[0]).toMatch(/^Instruct: .*\nQuery: a$/);
    await e.embed(['belge'], 'document');
    expect(bodies[1]!.input).toEqual(['belge']);
  });

  it('/rerank puanlarını belge sırasına koyar', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] }))) as unknown as typeof fetch;
    const r = new OpenAiReranker('qwen3-reranker-8b', { baseUrl: 'https://x/v1', apiKey: 'k', timeoutMs: 1000, fetchImpl });
    expect(await r.rerank('q', ['a', 'b'])).toEqual([0.1, 0.9]);
  });
});
