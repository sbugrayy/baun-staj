import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { MockProvider } from '../src/llm/mock.js';
import type { LlmProvider } from '../src/llm/types.js';
import { ek3Xlsx, login, multipartBody, setup, submitAndWait, TINY_PDF, validForm } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';

async function createWithDocs(app: FastifyInstance, cookie: string, form = validForm) {
  const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form, kvkkConsent: true } });
  const id = res.json().id as string;
  for (const [kind, name, buf, mime] of [
    ['ek1', 'ek1.pdf', TINY_PDF, 'application/pdf'],
    ['ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ] as const) {
    const m = multipartBody(name, buf, mime);
    await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
  }
  return id;
}

/** Belge incelemesini elle açılan kapıya kadar bekleten sağlayıcı (Evren'in dakikalar süren yanıtının benzeri). */
function gatedProvider() {
  const mock = new MockProvider();
  let open: () => void = () => {};
  let gate = new Promise<void>((r) => (open = r));
  const provider: LlmProvider = Object.assign(Object.create(Object.getPrototypeOf(mock)), mock, {
    async reviewDocument(input: Parameters<LlmProvider['reviewDocument']>[0]) {
      await gate;
      return mock.reviewDocument(input);
    },
  });
  return {
    provider,
    release: () => open(),
    reset: () => {
      gate = new Promise<void>((r) => (open = r));
    },
  };
}

async function notifications(app: FastifyInstance, cookie: string) {
  return (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie } })).json() as { title: string; body: string; link: string }[];
}

describe('ön kontrol arka planda çalışır', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const llm = gatedProvider();
  beforeAll(async () => ({ app, sql } = await setup({ llm: llm.provider, env: { CHECK_JOB_TIMEOUT_MS: '1500' } })));
  afterAll(async () => {
    llm.release();
    await app.checks.idle();
    await app.close();
    await sql.end();
  });

  it('gönderim hemen döner; başvuru listede "ön değerlendirme" görünür, bitince bildirim gider', async () => {
    llm.reset();
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);

    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    expect(sub.statusCode).toBe(202);
    expect(sub.json().status).toBe('on_kontrolde');

    // Sayfadan ayrılıp dönünce de durum korunur
    const listRes = await app.inject({ method: 'GET', url: '/api/applications', headers: { cookie } });
    expect(listRes.headers['cache-control']).toBe('no-store'); // tarayıcı eski durumu göstermesin
    const list = listRes.json();
    expect(list.find((a: { id: string }) => a.id === id)).toMatchObject({ status: 'on_kontrolde' });
    const detail = (await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie } })).json();
    expect(detail).toMatchObject({ status: 'on_kontrolde', editable: false, lastCheck: null });
    expect(detail.checkRequestedAt).toBeTruthy();

    // İkinci gönderim ve belge değişikliği engellenir
    expect((await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } })).statusCode).toBe(409);
    expect((await app.inject({ method: 'DELETE', url: `/api/applications/${id}/documents/ek3`, headers: { cookie } })).statusCode).toBe(409);

    llm.release();
    await app.checks.idle();
    const done = (await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie } })).json();
    expect(done.status).toBe('komisyon_bekliyor');
    expect(done.lastCheck.verdict).toBe('gecti');
    expect(done.events.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['on_kontrole_gonderildi', 'on_kontrol_gecti']));
    const n = await notifications(app, cookie);
    expect(n[0]).toMatchObject({ title: 'Başvurunuz ön kontrolden geçti', link: `/basvurular/${id}` });
  });

  it('zaman aşımında "tamamlanamadı" olur, öğrenci bildirim alır ve yeniden gönderebilir; geç gelen sonuç yok sayılır', async () => {
    llm.reset();
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    expect((await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } })).statusCode).toBe(202);
    await app.checks.idle(); // 1,5 sn sonra zaman aşımı

    const failed = (await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie } })).json();
    expect(failed).toMatchObject({ status: 'on_kontrol_hatasi', editable: true, lastCheck: null });
    expect(failed.checkError).toContain('zaman aşımı');
    const n = await notifications(app, cookie);
    expect(n[0]!.title).toBe('Ön kontrol tamamlanamadı');
    expect(n[0]!.body).toContain('yeniden ön kontrole gönderebilirsiniz');

    // Asılı kalan çağrı sonradan biterse durumu ezmez
    llm.release();
    await new Promise((r) => setTimeout(r, 50));
    const [row] = await sql`SELECT status, (SELECT count(*)::int FROM check_runs WHERE application_id = ${id}) AS runs FROM applications WHERE id = ${id}`;
    expect(row).toMatchObject({ status: 'on_kontrol_hatasi', runs: 0 });

    // Yeniden gönderim normal sonuçlanır (kapı artık açık)
    const again = await submitAndWait(app, id, cookie);
    expect(again.status).toBe('komisyon_bekliyor');
    expect(again.checkError).toBeNull();
  });

  it('sunucu iş sürerken yeniden başladıysa yarım kalan iş yeniden alınır', async () => {
    llm.release();
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    // Önceki süreçte başlamış ama bitmemiş iş: başlama zamanı süre sınırından çok eski
    await sql`
      UPDATE applications SET status = 'on_kontrolde', check_requested_at = now() - interval '1 hour',
        check_started_at = now() - interval '1 hour', check_attempts = 1
      WHERE id = ${id}`;
    app.checks.kick();
    await app.checks.idle();
    const [row] = await sql`SELECT status, check_attempts FROM applications WHERE id = ${id}`;
    expect(row).toMatchObject({ status: 'komisyon_bekliyor', check_attempts: 2 });
  });

  it('sunucu düzgün kapanırken süren işi bırakır; yeni sunucu zaman aşımını beklemeden alır', async () => {
    llm.reset();
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const { CheckQueue } = await import('../src/checklist/queue.js');
    const { loadChecklist } = await import('../src/checklist/load.js');
    const eski = new CheckQueue({ sql, llm: llm.provider, checklist: loadChecklist(), now: () => new Date('2026-06-01T09:00:00Z'), timeoutMs: 60_000, concurrency: 1 });
    await sql`UPDATE applications SET status = 'on_kontrolde', check_requested_at = now(), check_started_at = NULL, check_attempts = 0 WHERE id = ${id}`;
    eski.kick();
    await expect.poll(async () => (await sql`SELECT check_attempts AS n FROM applications WHERE id = ${id}`)[0]!.n).toBe(1);
    await eski.stop();
    const [birakilan] = await sql`SELECT check_started_at, check_attempts FROM applications WHERE id = ${id}`;
    expect(birakilan).toMatchObject({ check_started_at: null, check_attempts: 0 });

    llm.release();
    await eski.idle(); // eski sürecin geç sonucu yazılmaz
    app.checks.kick();
    await app.checks.idle();
    const [row] = await sql`SELECT status, (SELECT count(*)::int FROM check_runs WHERE application_id = ${id}) AS runs FROM applications WHERE id = ${id}`;
    expect(row).toMatchObject({ status: 'komisyon_bekliyor', runs: 1 });
  });

  it('çok kez yarım kalan iş tamamlanamadı olarak kapanır', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    await sql`
      UPDATE applications SET status = 'on_kontrolde', check_requested_at = now() - interval '1 hour',
        check_started_at = now() - interval '1 hour', check_attempts = 3
      WHERE id = ${id}`;
    app.checks.kick();
    await app.checks.idle();
    const [row] = await sql`SELECT status, check_error FROM applications WHERE id = ${id}`;
    expect(row!.status).toBe('on_kontrol_hatasi');
    expect(row!.check_error).toContain('3 denemede');
  });
});
