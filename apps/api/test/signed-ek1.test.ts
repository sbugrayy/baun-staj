import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import type { MailMessage, Mailer, SendResult } from '../src/mail/mailer.js';
import { login, multipartBody, setup, TINY_PDF, validForm } from './helpers.js';

const COMMISSION = 'komisyon@balikesir.edu.tr';
const BUREAU = 'stajburosu@balikesir.edu.tr';
const ADVISOR = 'danisman@balikesir.edu.tr';
const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const MEHMET = 'mehmet.kaya@ogr.balikesir.edu.tr';

class FakeMailer implements Mailer {
  readonly kind = 'smtp' as const;
  sent: MailMessage[] = [];
  failNext = false;
  async send(msg: MailMessage): Promise<SendResult> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('SMTP bağlantısı reddedildi');
    }
    this.sent.push(msg);
    return { transport: 'smtp', messageId: `<test-${this.sent.length}@staj>` };
  }
}

/** Komisyonun onayladığı bir başvuruyu doğrudan veritabanına yazar. */
async function approved(sql: Sql, dir: string, email: string, form: typeof validForm) {
  const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
  const [a] = await sql<{ id: string }[]>`
    INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
    VALUES (${u!.id}, 'komisyon_onayladi', ${sql.json(form)}, ${form.internshipType}, ${form.startDate}, ${form.endDate}, now(), now())
    RETURNING id`;
  const ek1 = path.join(dir, `${a!.id}-ek1.pdf`);
  await writeFile(ek1, TINY_PDF);
  await sql`INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path)
            VALUES (${a!.id}, 'ek1', 'ek1.pdf', 'application/pdf', ${TINY_PDF.length}, ${ek1})`;
  return a!.id;
}

describe('imzalı EK-1 yükleme', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const mailer = new FakeMailer();
  let ayseId: string;

  beforeAll(async () => {
    ({ app, sql } = await setup({ mailer, today: '2026-06-20' }));
    const dir = await mkdtemp(path.join(tmpdir(), 'staj-imzali-'));
    ayseId = await approved(sql, dir, AYSE, validForm);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  async function upload(who: string, buf: Buffer, name = 'imzali.pdf', mime = 'application/pdf') {
    const cookie = await login(app, who);
    const m = multipartBody(name, buf, mime);
    return app.inject({
      method: 'POST',
      url: `/api/applications/${ayseId}/signed-ek1`,
      headers: { cookie, ...m.headers },
      payload: m.payload,
    });
  }

  it('staj bürosuna iletilmeden yükleme 409 verir', async () => {
    const r = await upload(COMMISSION, TINY_PDF);
    expect(r.statusCode, r.body).toBe(409);
  });

  it('öğrenci ve danışman yükleyemez', async () => {
    const cookie = await login(app, COMMISSION);
    const d = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: { applicationIds: [ayseId] } });
    expect(d.statusCode, d.body).toBe(201);
    expect((await upload(AYSE, TINY_PDF)).statusCode).toBe(403);
    expect((await upload(ADVISOR, TINY_PDF)).statusCode).toBe(403);
  });

  it('staj bürosu yükler; öğrenciye e-posta ve bildirim gider', async () => {
    const before = mailer.sent.length;
    const r = await upload(BUREAU, TINY_PDF);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().mail.status).toBe('gonderildi');

    const msg = mailer.sent[before]!;
    expect(msg.to).toBe(AYSE);
    expect(msg.attachments).toHaveLength(1);
    expect(msg.attachments[0]!.filename.endsWith('_EK-1_imzali.pdf')).toBe(true);

    const [n] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications n JOIN users u ON u.id = n.user_id
      WHERE u.email = ${AYSE} AND n.title = 'İmzalı EK-1 formunuz hazır'`;
    expect(n!.n).toBe(1);
  });

  it('öğrenci imzalı formu indirir, belgeler listesinde görünmez; başkası göremez', async () => {
    const cookie = await login(app, AYSE);
    const d = await app.inject({ method: 'GET', url: `/api/applications/${ayseId}`, headers: { cookie } });
    expect(d.statusCode).toBe(200);
    expect(d.json().signedEk1).not.toBeNull();
    expect(d.json().documents.map((x: { kind: string }) => x.kind)).not.toContain('ek1_imzali');

    const f = await app.inject({ method: 'GET', url: `/api/applications/${ayseId}/signed-ek1`, headers: { cookie } });
    expect(f.statusCode).toBe(200);
    expect(f.rawPayload.equals(TINY_PDF)).toBe(true);

    const other = await login(app, MEHMET);
    const g = await app.inject({ method: 'GET', url: `/api/applications/${ayseId}/signed-ek1`, headers: { cookie: other } });
    expect(g.statusCode).toBe(404);
  });

  it('PDF/PNG/JPEG olmayan dosya 415 ile reddedilir', async () => {
    const r = await upload(BUREAU, Buffer.from('merhaba'), 'x.txt', 'text/plain');
    expect(r.statusCode, r.body).toBe(415);
  });

  it('e-posta hatası yüklemeyi bozmaz', async () => {
    mailer.failNext = true;
    const r = await upload(BUREAU, TINY_PDF);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().mail.status).toBe('hata');
    const rows = await sql<{ note: string }[]>`
      SELECT note FROM application_events WHERE application_id = ${ayseId} AND type = 'imzali_ek1_epostasi' AND note LIKE 'hata:%'`;
    expect(rows).toHaveLength(1);
    // Dosya kayıtlı kalır
    const cookie = await login(app, AYSE);
    const f = await app.inject({ method: 'GET', url: `/api/applications/${ayseId}/signed-ek1`, headers: { cookie } });
    expect(f.statusCode).toBe(200);
  });
});
