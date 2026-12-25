import { rename } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { MockProvider } from '../src/llm/mock.js';
import type { EvaluationReviewInput, LogbookSummaryInput } from '../src/llm/types.js';
import { ReviewQueue } from '../src/logbook/queue.js';
import { login, multipartBody, setup, textPdf, validForm } from './helpers.js';

const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';

/** Özeti, elle açılan kapıya kadar bekleten sağlayıcı (Evren'in dakikalar süren yanıtının benzeri). */
class GatedLlm extends MockProvider {
  open: () => void = () => {};
  gate = Promise.resolve();
  seen: string[] = [];
  close() {
    this.gate = new Promise<void>((r) => (this.open = r));
  }
  override async summarizeLogbook(input: LogbookSummaryInput) {
    this.seen.push(input.text);
    await this.gate;
    return super.summarizeLogbook(input);
  }
  override async reviewEvaluationForm(input: EvaluationReviewInput) {
    this.seen.push('sicil');
    await this.gate;
    return super.reviewEvaluationForm(input);
  }
}

describe('defter ve sicil fişi incelemesi arka planda', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const llm = new GatedLlm();
  let student: string;
  let komisyon: string;
  let id: string;

  beforeAll(async () => {
    ({ app, sql } = await setup({ llm, today: '2026-09-01', env: { CHECK_JOB_TIMEOUT_MS: '1500' } }));
    student = await login(app, AYSE);
    komisyon = await login(app, 'komisyon@balikesir.edu.tr');
  });
  beforeEach(async () => {
    llm.open();
    await app.reviews.idle();
    llm.seen = [];
    await sql`DELETE FROM notifications`;
    const [a] = await sql<{ id: string }[]>`
      INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
      SELECT id, 'komisyon_onayladi', ${sql.json(validForm)}, 'yaz', ${validForm.startDate}, ${validForm.endDate}, now(), now() FROM users WHERE email = ${AYSE}
      RETURNING id`;
    id = a!.id;
  });
  afterAll(async () => {
    llm.open();
    await app.reviews.idle();
    await app.close();
    await sql.end();
  });

  const pdf = (mark: string) => textPdf(['STAJ DEFTERI', 'Tarih: 03.08.2026', `${mark} modulunu yazdim ve birim testlerini calistirdim.`]);
  async function upload(what: string, cookie: string, buf: Buffer) {
    const m = multipartBody('dosya.pdf', buf, 'application/pdf');
    const res = await app.inject({ method: 'POST', url: `/api/applications/${id}/${what}`, headers: { cookie, ...m.headers }, payload: m.payload });
    expect(res.statusCode).toBe(201);
  }
  const get = async (cookie = komisyon) => (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie } })).json();
  const rerun = (what: string) => app.inject({ method: 'POST', url: `/api/applications/${id}/${what}/review`, headers: { cookie: komisyon } });
  const titles = async () => (await sql<{ title: string }[]>`SELECT title FROM notifications ORDER BY created_at`).map((n) => n.title);

  it('yükleme beklemeden döner; inceleme bitince rapor ve bildirim gelir', async () => {
    llm.close();
    await upload('logbook', student, pdf('Rapor'));
    expect(await get(student)).toMatchObject({ review: null, logbook: { reviewPending: true, reviewError: null } });
    const list = (await app.inject({ method: 'GET', url: '/api/logbooks', headers: { cookie: komisyon } })).json();
    expect(list.find((r: { applicationId: string }) => r.applicationId === id)).toMatchObject({ reviewPending: true, reviewed: false });
    expect(await titles()).toEqual([]);
    expect((await rerun('logbook')).statusCode).toBe(202); // süren iş ikinci kez başlamaz
    llm.open();
    await app.reviews.idle();
    expect((await get()).logbook.reviewPending).toBe(false);
    expect((await get()).review.ai).not.toBeNull();
    expect(llm.seen).toHaveLength(1);
    expect((await titles()).filter((t) => t === 'Staj defteriniz alındı')).toHaveLength(1);
  });

  it('inceleme sürerken yeni sürüm yüklenirse eski dosyanın sonucu yazılmaz', async () => {
    llm.close();
    await upload('logbook', student, pdf('Birinci'));
    await expect.poll(() => llm.seen.length).toBe(1);
    await upload('logbook', student, pdf('Ikinci'));
    await expect.poll(() => llm.seen.length).toBe(2);
    llm.open();
    await app.reviews.idle();
    const rows = await sql`SELECT r.version, l.extracted_text AS text FROM logbook_reviews r JOIN logbooks l ON l.id = r.logbook_id WHERE l.application_id = ${id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: 2, text: expect.stringContaining('Ikinci') });
    expect((await titles()).filter((t) => t === 'Staj defteriniz alındı')).toHaveLength(1);
  });

  it('zaman aşımında hata görünür, defter yine komisyona düşer, "Yeniden incele" çalışır', async () => {
    llm.close();
    await upload('logbook', student, pdf('Rapor'));
    await app.reviews.idle();
    expect(await get()).toMatchObject({ review: null, logbook: { reviewPending: false, reviewError: expect.stringContaining('zaman aşımı') } });
    expect(await titles()).toEqual(expect.arrayContaining(['Staj defteriniz alındı', 'Staj defteri yüklendi']));
    llm.open();
    expect((await rerun('logbook')).statusCode).toBe(202);
    await app.reviews.idle();
    expect(await get()).toMatchObject({ review: { ai: {} }, logbook: { reviewError: null } });
  });

  it('kapanan sunucu işi bırakır, yenisi alır', async () => {
    await upload('logbook', student, pdf('Rapor'));
    await app.reviews.idle();
    llm.close();
    await sql`UPDATE logbooks SET review_requested_at = now(), review_attempts = 0 WHERE application_id = ${id}`;
    const old = new ReviewQueue({ sql, llm, now: () => new Date(), log: () => {} }, { timeoutMs: 60_000, concurrency: 1 });
    old.kick();
    await expect.poll(() => llm.seen.length).toBe(2);
    await old.stop();
    const [row] = await sql`SELECT review_started_at, review_attempts FROM logbooks WHERE application_id = ${id}`;
    expect(row).toMatchObject({ review_started_at: null, review_attempts: 0 });
    llm.open();
    await old.idle();
    expect((await get()).logbook.reviewPending).toBe(true); // eski sürecin geç sonucu yazılmadı
    app.reviews.kick();
    await app.reviews.idle();
    expect((await get()).logbook.reviewPending).toBe(false);
  });

  it('sicil fişi aynı stajın defter incelemesini bekler; dosya kaybolursa eski rapor korunur', async () => {
    llm.close();
    await upload('logbook', student, pdf('Rapor'));
    await expect.poll(() => llm.seen.length).toBe(1);
    await upload('evaluation-form?receivedOn=2026-08-31', komisyon, textPdf(['Ogrenci No: 202113709001', 'Devam ettigi gun: 20', 'Imza Kase']));
    expect((await get()).evaluationForm).toMatchObject({ reviewPending: true, aiReport: null });
    expect((await get(student)).evaluationForm).toEqual({ receivedOn: '2026-08-31' });
    expect(llm.seen).not.toContain('sicil');
    llm.open();
    await app.reviews.idle();
    const { evaluationForm } = await get();
    expect(evaluationForm.reviewPending).toBe(false);
    expect(evaluationForm.aiReport.warnings.map((w: { code: string }) => w.code)).toContain('E09'); // defterdeki 1 günle karşılaştırıldı

    const [ev] = await sql<{ p: string }[]>`SELECT storage_path AS p FROM evaluation_forms WHERE application_id = ${id}`;
    await rename(ev!.p, `${ev!.p}.x`);
    await sql`UPDATE evaluation_forms SET review_requested_at = now(), review_attempts = 0 WHERE application_id = ${id}`;
    app.reviews.kick();
    await app.reviews.idle();
    const after = (await get()).evaluationForm;
    expect(after.reviewError).toContain('bulunamadı');
    expect(after.aiReport).toEqual(evaluationForm.aiReport);
    expect(await titles()).toContain('Sicil fişi incelenemedi');
  });

  const fis = () => textPdf(['STAJ SICIL FISI', 'Ogrenci No: 202113709001', 'Devam ettigi gun: 17', 'Imza Kase']);
  const codes = async () => ((await get()).evaluationForm.aiReport?.warnings ?? []).map((w: { code: string }) => w.code);

  it('sicil fişi defterden önce incelenmişse gün farkı (E09) defter incelenince eklenir', async () => {
    await upload('evaluation-form?receivedOn=2026-08-31', komisyon, fis());
    await app.reviews.idle();
    expect(await codes()).not.toContain('E09');
    await upload('logbook', student, pdf('Rapor'));
    await app.reviews.idle();
    expect(await codes()).toContain('E09');
    const once = (await titles()).filter((t) => t === 'Defter ile sicil fişi uyuşmuyor').length; // komisyon üyesi başına bir
    expect(once).toBeGreaterThan(0);
    await rerun('logbook'); // fark aynı: yeni bildirim gitmez
    await app.reviews.idle();
    expect((await codes()).filter((c: string) => c === 'E09')).toHaveLength(1);
    expect((await titles()).filter((t) => t === 'Defter ile sicil fişi uyuşmuyor')).toHaveLength(once);
  });

  it('fiş incelemesi sürerken yüklenen defterle gün farkı da kaçmaz', async () => {
    llm.close();
    await upload('evaluation-form?receivedOn=2026-08-31', komisyon, fis());
    await expect.poll(() => llm.seen).toContain('sicil');
    await upload('logbook', student, pdf('Rapor'));
    llm.open();
    await app.reviews.idle();
    expect((await codes()).filter((c: string) => c === 'E09')).toHaveLength(1);
  });

  it('inceleme sürerken başvuru silinirse sonuç sessizce düşer', async () => {
    llm.close();
    await upload('logbook', student, pdf('Rapor'));
    await expect.poll(() => llm.seen.length).toBe(1);
    const res = await app.inject({ method: 'DELETE', url: `/api/applications/${id}`, headers: { cookie: komisyon }, payload: { reason: 'Test kaydı', studentNo: validForm.studentNo } });
    expect(res.statusCode).toBe(200);
    llm.open();
    await app.reviews.idle();
    expect(await titles()).toEqual(['Başvurunuz silindi']);
  });
});
