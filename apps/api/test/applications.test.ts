import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import type { DocumentReviewInput, LlmProvider } from '../src/llm/types.js';
import { ek3Xlsx, login, multipartBody, setup, TINY_PDF, validForm } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const OTHER_STUDENT = 'mehmet.kaya@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';

async function createWithDocs(app: FastifyInstance, cookie: string, form = validForm) {
  const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form, kvkkConsent: true } });
  expect(res.statusCode).toBe(201);
  const id = res.json().id as string;
  const up = async (kind: string, name: string, buf: Buffer, mime: string) => {
    const m = multipartBody(name, buf, mime);
    const r = await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
    expect(r.statusCode, r.body).toBe(201);
  };
  await up('ek1', 'ek1.pdf', TINY_PDF, 'application/pdf');
  await up('ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return id;
}

describe('başvuru akışı (mock LLM)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  beforeAll(async () => ({ app, sql } = await setup()));
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('giriş yapmadan başvuru listesine erişilemez', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/applications' });
    expect(res.statusCode).toBe(401);
  });

  it('KVKK rızası olmadan başvuru oluşturulamaz', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: validForm, kvkkConsent: false } });
    expect(res.statusCode).toBe(400);
  });

  it('kurallara uyan başvuru komisyona gider; komisyon onaylar', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    expect(sub.statusCode, sub.body).toBe(200);
    const body = sub.json();
    const errors = body.report.findings.filter((f: { status: string; severity: string }) => f.status === 'hata' && f.severity === 'engelleyici');
    expect(errors).toEqual([]);
    expect(body.status).toBe('komisyon_bekliyor');

    const kcookie = await login(app, COMMISSION);
    const list = await app.inject({ method: 'GET', url: '/api/applications?status=komisyon_bekliyor', headers: { cookie: kcookie } });
    expect(list.json().map((a: { id: string }) => a.id)).toContain(id);
    const notes = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: kcookie } });
    expect(notes.json()[0].title).toBe('Yeni staj başvurusu');

    const dec = await app.inject({ method: 'POST', url: `/api/applications/${id}/decision`, headers: { cookie: kcookie }, payload: { decision: 'onayla' } });
    expect(dec.json().status).toBe('komisyon_onayladi');
  });

  it('hatalı başvuru gerekçesiyle geri çevrilir, öğrenci ısrar edebilir', async () => {
    const cookie = await login(app, STUDENT);
    // Çarşamba başlangıç, 15 Temmuz'u kapsıyor ve 19 iş günü var ama 20 beyan ediliyor
    const id = await createWithDocs(app, cookie, { ...validForm, internshipNo: 'II', startDate: '2026-07-08', endDate: '2026-08-03' });
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const body = sub.json();
    expect(body.status).toBe('ai_geri_cevirdi');
    const ids = body.report.findings.filter((f: { status: string }) => f.status === 'hata').map((f: { itemId: string }) => f.itemId);
    expect(ids).toContain('T01');
    expect(ids).toContain('T02');
    const t02 = body.report.findings.find((f: { itemId: string }) => f.itemId === 'T02');
    expect(t02.message).toContain('15.07.2026');

    const short = await app.inject({ method: 'POST', url: `/api/applications/${id}/insist`, headers: { cookie }, payload: { reason: 'kısa' } });
    expect(short.statusCode).toBe(400);
    const ins = await app.inject({
      method: 'POST',
      url: `/api/applications/${id}/insist`,
      headers: { cookie },
      payload: { reason: 'Firma Çarşamba başlatıyor, yazılı onayı komisyona ayrıca sunacağım.' },
    });
    expect(ins.json().status).toBe('komisyon_bekliyor');
  });

  it('eksik evrak G01 ile geri çevrilir', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: { ...validForm, isPaid: true }, kvkkConsent: true } });
    const id = res.json().id;
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const g01 = sub.json().report.findings.find((f: { itemId: string }) => f.itemId === 'G01');
    expect(g01.status).toBe('hata');
    expect(g01.message).toContain('EK-2');
  });

  it('başka öğrencinin başvurusu görülemez', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const other = await login(app, OTHER_STUDENT);
    const res = await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie: other } });
    expect(res.statusCode).toBe(404);
  });

  it('desteklenmeyen dosya türü reddedilir', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: validForm, kvkkConsent: true } });
    const m = multipartBody('x.exe', Buffer.from('MZ....'), 'application/pdf');
    const r = await app.inject({ method: 'POST', url: `/api/applications/${res.json().id}/documents/ek1`, headers: { cookie, ...m.headers }, payload: m.payload });
    expect(r.statusCode).toBe(415);
  });

  it('iş günü önizlemesi 15 Temmuz’u atlar', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/meta/workdays?start=2026-07-06&days=20' });
    expect(res.json()).toMatchObject({ end: '2026-08-03', count: 20 });
  });
});

describe('LLM bulguları', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const seen: DocumentReviewInput[] = [];
  const fake: LlmProvider = {
    name: 'fake',
    visionModel: 'fake-vl',
    textModel: 'fake-t',
    async reviewDocument(input) {
      seen.push(input);
      return {
        findings: input.items.map((i) =>
          i.id === 'S02'
            ? { itemId: i.id, status: 'hata' as const, message: 'İşveren kaşesi bulunamadı.' }
            : { itemId: i.id, status: 'gecti' as const },
        ),
      };
    },
    async summarizeLogbook() {
      return { summary: '', topics: [], technologies: [], concerns: [] };
    },
    async transcribePages() {
      return '';
    },
    async reviewEvaluationForm() {
      throw new Error('kullanılmaz');
    },
    async chat() {
      return '';
    },
  };
  beforeAll(async () => ({ app, sql } = await setup({ llm: fake })));
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('LLM engelleyici hata bulursa başvuru geri çevrilir ve belge görüntüsü gönderilir', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const body = sub.json();
    expect(body.status).toBe('ai_geri_cevirdi');
    const s02 = body.report.findings.find((f: { itemId: string }) => f.itemId === 'S02');
    expect(s02).toMatchObject({ status: 'hata', source: 'llm', message: 'İşveren kaşesi bulunamadı.' });
    const ek1 = seen.find((s) => s.kind === 'ek1')!;
    expect(ek1.images.length).toBe(1);
    expect(ek1.items.map((i) => i.id)).toContain('G03');
    // Kural motorunun maddeleri LLM'e gönderilmez
    expect(ek1.items.map((i) => i.id)).not.toContain('T02');
  });
});
