import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { seedDemoApplications } from '../src/lib/demo-applications.js';
import { login, multipartBody, setup, TINY_PDF, validForm } from './helpers.js';

const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const MEHMET = 'mehmet.kaya@ogr.balikesir.edu.tr';

describe('başvuru silme ve geri çekme', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let storage: string;
  let ayse: string;
  let mehmet: string;
  let komisyon: string;

  beforeAll(async () => {
    ({ app, sql, storage } = await setup());
    [ayse, mehmet, komisyon] = await Promise.all([login(app, AYSE), login(app, MEHMET), login(app, 'komisyon@balikesir.edu.tr')]);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });
  const titles = async (cookie: string) => ((await call('GET', '/api/notifications', cookie)).json() as { title: string }[]).map((n) => n.title);
  const exists = (p: string) => access(p).then(() => true, () => false);

  /** Belgeli başvuru; `status` verilirse komisyona ulaşmış sayılır. */
  async function create(status?: string): Promise<string> {
    const id = (await call('POST', '/api/applications', ayse, { form: validForm, kvkkConsent: true })).json().id as string;
    const m = multipartBody('ek1.pdf', TINY_PDF, 'application/pdf');
    await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/ek1`, headers: { cookie: ayse, ...m.headers }, payload: m.payload });
    if (status) await sql`UPDATE applications SET status = ${status}, submitted_at = now() WHERE id = ${id}`;
    return id;
  }
  const flags = async (id: string, cookie = ayse) => {
    const a = (await call('GET', `/api/applications/${id}`, cookie)).json();
    return [a.canDelete, a.canWithdraw];
  };

  it('öğrenci komisyona ulaşmamış başvurusunu belgeleriyle siler; başkası silemez', async () => {
    const id = await create();
    expect(await exists(path.join(storage, 'applications', id))).toBe(true);
    expect(await flags(id)).toEqual([true, false]);
    expect((await call('DELETE', `/api/applications/${id}`, mehmet)).statusCode).toBe(404);
    expect((await call('POST', `/api/applications/${id}/withdraw`, ayse)).statusCode).toBe(409);
    expect((await call('DELETE', `/api/applications/${id}`, ayse)).statusCode).toBe(200);
    expect((await call('GET', `/api/applications/${id}`, ayse)).statusCode).toBe(404);
    expect(await exists(path.join(storage, 'applications', id))).toBe(false);
  });

  it('komisyona ulaşmış başvuru silinmez, geri çekilir; komisyona haber gider ve karar verilemez', async () => {
    const id = await create('komisyon_bekliyor');
    expect(await flags(id)).toEqual([false, true]);
    expect((await call('DELETE', `/api/applications/${id}`, ayse)).statusCode).toBe(409);
    expect((await call('POST', `/api/applications/${id}/withdraw`, ayse, { reason: 'Başka işyeri buldum' })).json().status).toBe('geri_cekildi');
    expect(await titles(komisyon)).toContain('Başvuru geri çekildi');
    expect((await call('POST', `/api/applications/${id}/decision`, komisyon, { decision: 'onayla' })).statusCode).toBe(409);
    expect((await call('POST', `/api/applications/${id}/submit`, ayse)).statusCode).toBe(409);
    expect((await call('POST', `/api/applications/${id}/withdraw`, ayse)).statusCode).toBe(409);
    expect(await flags(id)).toEqual([false, false]);
  });

  it('düzeltme istenip AI ön kontrolünde kalan başvuru da komisyonun bildiği başvurudur, silinmez', async () => {
    const id = await create('ai_geri_cevirdi');
    expect(await flags(id)).toEqual([false, true]);
  });

  it('staj bürosuna iletilmiş ya da reddedilmiş başvuru geri çekilemez', async () => {
    expect(await flags(await create('komisyon_reddetti'))).toEqual([false, false]);
    const id = await create('komisyon_onayladi');
    expect(await flags(id)).toEqual([false, true]);
    expect((await call('POST', '/api/bureau/dispatches', komisyon, { applicationIds: [id] })).statusCode).toBe(201);
    const res = await call('POST', `/api/applications/${id}/withdraw`, ayse);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('staj komisyonuyla görüşün');
  });

  it('geri çekme ve büro gönderimi aynı anda gelirse yalnız biri geçer', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await create('komisyon_onayladi');
      const [w, d] = await Promise.all([
        call('POST', `/api/applications/${id}/withdraw`, ayse),
        call('POST', '/api/bureau/dispatches', komisyon, { applicationIds: [id] }),
      ]);
      expect([w.statusCode === 200, d.statusCode === 201].filter(Boolean)).toHaveLength(1);
    }
  });

  it('komisyon gerekçe ve öğrenci numarasıyla her şeyi siler; iz kalır, öğrenci bilgilenir', async () => {
    const id = await create('komisyon_onayladi');
    const did = (await call('POST', '/api/bureau/dispatches', komisyon, { applicationIds: [id] })).json().id as string;
    const [d] = await sql<{ emlPath: string }[]>`SELECT eml_path AS "emlPath" FROM bureau_dispatches WHERE id = ${did}`;
    for (const k of ['logbooks', 'evaluation-forms']) {
      await mkdir(path.join(storage, k, id), { recursive: true });
      await writeFile(path.join(storage, k, id, 'x.pdf'), 'x');
    }
    const url = `/api/applications/${id}`;
    expect((await call('DELETE', url, komisyon)).statusCode).toBe(400);
    expect((await call('DELETE', url, komisyon, { reason: 'Test kaydı', studentNo: '1' })).statusCode).toBe(400);
    expect((await call('DELETE', url, komisyon, { reason: 'Test kaydı', studentNo: validForm.studentNo })).json()).toEqual({ ok: true, keptDispatch: false });

    for (const p of [`applications/${id}`, `logbooks/${id}`, `evaluation-forms/${id}`, `dispatches/${did}`]) expect(await exists(path.join(storage, p)), p).toBe(false);
    expect(await exists(d!.emlPath)).toBe(false);
    expect((await call('GET', `/api/bureau/dispatches/${did}`, komisyon)).statusCode).toBe(404);
    const [log] = await sql`SELECT l.reason, l.status, u.email FROM deletion_log l JOIN users u ON u.id = l.deleted_by WHERE application_id = ${id}`;
    expect(log).toEqual({ reason: 'Test kaydı', status: 'komisyon_onayladi', email: 'komisyon@balikesir.edu.tr' });
    const [n] = await sql`SELECT count(*)::int AS n FROM notifications WHERE link LIKE ${`%${id}`} OR link LIKE ${`%${did}`}`;
    expect(n!.n).toBe(0);
    expect(await titles(ayse)).toContain('Başvurunuz silindi');
  });

  it('toplu listede başka öğrenci varsa liste saklanır; gönderilememiş liste varken silinmez', async () => {
    const [a, b] = [await create('komisyon_onayladi'), await create('komisyon_onayladi')];
    const did = (await call('POST', '/api/bureau/dispatches', komisyon, { applicationIds: [a, b] })).json().id as string;
    const body = { reason: 'Test kaydı', studentNo: validForm.studentNo };
    await sql`UPDATE bureau_dispatches SET status = 'hata' WHERE id = ${did}`;
    expect((await call('DELETE', `/api/applications/${a}`, komisyon, body)).statusCode).toBe(409);
    await sql`UPDATE bureau_dispatches SET status = 'gonderildi' WHERE id = ${did}`;
    expect((await call('DELETE', `/api/applications/${a}`, komisyon, body)).json().keptDispatch).toBe(true);
    const left = (await call('GET', `/api/bureau/dispatches/${did}`, komisyon)).json();
    expect(left.items.map((i: { applicationId: string }) => i.applicationId)).toEqual([b]);
  });

  it('komisyonun sildiği örnek başvuru seed ile geri gelmez', async () => {
    expect(await seedDemoApplications(sql, storage)).toBeGreaterThan(0);
    const [demo] = await sql<{ id: string; no: string }[]>`
      SELECT a.id, a.form->>'studentNo' AS no FROM applications a JOIN application_events e ON e.application_id = a.id WHERE e.note = 'örnek veri' LIMIT 1`;
    expect((await call('DELETE', `/api/applications/${demo!.id}`, komisyon, { reason: 'Örnek kayıt', studentNo: demo!.no })).statusCode).toBe(200);
    expect(await seedDemoApplications(sql, storage)).toBe(0);
  });
});
