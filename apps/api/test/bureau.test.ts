import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { Sql } from '../src/db.js';
import { rowFromForm, studentEk3Template } from '../src/mail/ek3.js';
import { FileMailer, type MailMessage, type Mailer, type SendResult } from '../src/mail/mailer.js';
import { login, setup, TINY_PDF, validForm } from './helpers.js';

const COMMISSION = 'komisyon@balikesir.edu.tr';
const BUREAU = 'stajburosu@balikesir.edu.tr';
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

const mehmetForm = {
  ...validForm,
  fullName: 'Mehmet Kaya',
  nationalId: '10000000078',
  studentNo: '202113709002',
  email: 'mehmet.kaya@ogr.balikesir.edu.tr',
  internshipNo: 'II',
  startDate: '2026-07-06',
  endDate: '2026-07-31',
  declaredDays: 19,
  companyName: 'Marmara Bilişim Ltd. Şti.',
};

/** Komisyonun onayladığı bir başvuruyu doğrudan veritabanına yazar. */
async function approved(sql: Sql, dir: string, email: string, form: typeof validForm, ek3?: Buffer) {
  const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
  const [a] = await sql<{ id: string }[]>`
    INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
    VALUES (${u!.id}, 'komisyon_onayladi', ${sql.json(form)}, ${form.internshipType}, ${form.startDate}, ${form.endDate}, now(), now())
    RETURNING id`;
  const ek1 = path.join(dir, `${a!.id}-ek1.pdf`);
  await writeFile(ek1, TINY_PDF);
  await sql`INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path)
            VALUES (${a!.id}, 'ek1', 'ek1.pdf', 'application/pdf', ${TINY_PDF.length}, ${ek1})`;
  if (ek3) {
    const p = path.join(dir, `${a!.id}-ek3.xlsx`);
    await writeFile(p, ek3);
    await sql`INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path)
              VALUES (${a!.id}, 'ek3', 'ek3.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ${ek3.length}, ${p})`;
  }
  return a!.id;
}

async function readSheet(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

describe('staj bürosuna toplu gönderim', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let dir: string;
  const mailer = new FakeMailer();
  let ayseId: string;
  let mehmetId: string;

  beforeAll(async () => {
    ({ app, sql } = await setup({ mailer, today: '2026-06-20' }));
    dir = await mkdtemp(path.join(tmpdir(), 'staj-bureau-'));
    // Ayşe şablona uygun EK-3 yüklemiş (işletme bilgileri dolu); Mehmet'in EK-3'ü yok
    const row = rowFromForm(validForm as never, 'Bilgisayar Mühendisliği');
    row[14] = 'Altıeylül, Balıkesir';
    row[15] = 42;
    row[17] = '1234567890';
    row[20] = 'TR330006100519786457841326';
    ayseId = await approved(sql, dir, AYSE, validForm, await studentEk3Template(row));
    mehmetId = await approved(sql, dir, MEHMET, mehmetForm);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('öğrenci ve staj bürosu gönderim başlatamaz', async () => {
    for (const who of [AYSE, BUREAU]) {
      const cookie = await login(app, who);
      const r = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: {} });
      expect(r.statusCode).toBe(403);
    }
  });

  it('komisyon bekleyen onaylı başvuruları ve alıcıyı görür', async () => {
    const cookie = await login(app, COMMISSION);
    const r = await app.inject({ method: 'GET', url: '/api/bureau/pending', headers: { cookie } });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.recipient).toBe(BUREAU);
    expect(body.applications.map((a: { id: string }) => a.id).sort()).toEqual([ayseId, mehmetId].sort());
  });

  it('Excel önizlemesi indirilebilir', async () => {
    const cookie = await login(app, COMMISSION);
    const r = await app.inject({ method: 'GET', url: '/api/bureau/preview.xlsx', headers: { cookie } });
    expect(r.statusCode).toBe(200);
    const wb = await readSheet(r.rawPayload);
    expect(wb.worksheets[0]!.getCell(4, 2).value).toBe('Ayşe Yılmaz');
  });

  it('tek e-postada toplu EK-3 Excel ve onaylı EK-1 dosyalarını staj bürosuna gönderir', async () => {
    const cookie = await login(app, COMMISSION);
    const r = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: {} });
    expect(r.statusCode, r.body).toBe(201);
    const d = r.json();
    expect(d.status).toBe('gonderildi');
    expect(d.items).toHaveLength(2);

    expect(mailer.sent).toHaveLength(1);
    const msg = mailer.sent[0]!;
    expect(msg.to).toBe(BUREAU);
    expect(msg.subject).toContain('2 öğrenci');
    const names = msg.attachments.map((a) => a.filename);
    expect(names[0]).toMatch(/^EK-3_Staj_Listesi_.*\.xlsx$/);
    // Sıra: başlangıç tarihine göre (Mehmet 6 Temmuz, Ayşe 3 Ağustos)
    expect(names.slice(1)).toEqual(['01_202113709002_Mehmet_Kaya_EK-1.pdf', '02_202113709001_Ayse_Yilmaz_EK-1.pdf']);

    const wb = await readSheet(msg.attachments[0]!.content!);
    const ws = wb.getWorksheet('EK-3')!;
    expect(ws.getCell(2, 1).value).toBe('Sıra No');
    expect(ws.getCell(2, 21).value).toBe('İşletme IBAN No');
    expect(ws.getCell(3, 2).value).toBe('Mehmet Kaya');
    expect(ws.getCell(3, 14).value).toBe('Marmara Bilişim Ltd. Şti.');
    // Ayşe'nin satırı kendi EK-3 dosyasından: işletme ayrıntıları dolu
    expect(ws.getCell(4, 1).value).toBe(2);
    expect(ws.getCell(4, 3).value).toBe('10000000146');
    expect(ws.getCell(4, 21).value).toBe('TR330006100519786457841326');
    expect((ws.getCell(4, 9).value as Date).toISOString().slice(0, 10)).toBe('2026-08-03');
    const ozet = wb.getWorksheet('Gönderim özeti')!;
    expect(ozet.getCell(2, 7).value).toContain('Başvuru formu');
    expect(ozet.getCell(3, 7).value).toBe('Başvuru formu + öğrencinin EK-3 dosyası (işletme ayrıntıları)');
    expect(msg.text).toContain('Mehmet Kaya (202113709002)');
  });

  it('aynı başvuru ikinci kez gönderilmez', async () => {
    const cookie = await login(app, COMMISSION);
    const r = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: { applicationIds: [ayseId] } });
    expect(r.statusCode).toBe(409);
    const p = await app.inject({ method: 'GET', url: '/api/bureau/pending', headers: { cookie } });
    expect(p.json().applications).toEqual([]);
  });

  it('öğrenci sistem içi bildirim alır, başvurusunda gönderim görünür', async () => {
    const cookie = await login(app, AYSE);
    const n = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie } });
    expect(n.json()[0].title).toBe('Başvurunuz staj bürosuna iletildi');
    const a = await app.inject({ method: 'GET', url: `/api/applications/${ayseId}`, headers: { cookie } });
    expect(a.json().bureauDispatch.status).toBe('gonderildi');
    expect(a.json().events.map((e: { type: string }) => e.type)).toContain('staj_burosuna_iletildi');
  });

  it('staj bürosu gönderimleri listeler ve Excel’i indirir', async () => {
    const cookie = await login(app, BUREAU);
    const n = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie } });
    expect(n.json()[0].title).toBe('Yeni staj listesi');
    const list = await app.inject({ method: 'GET', url: '/api/bureau/dispatches', headers: { cookie } });
    const [d] = list.json();
    expect(d.count).toBe(2);
    const x = await app.inject({ method: 'GET', url: `/api/bureau/dispatches/${d.id}/excel`, headers: { cookie } });
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
  });

  it('SMTP hatasında gönderim hata olarak kalır ve yeniden denenebilir', async () => {
    const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = 'zeynep.demir@ogr.balikesir.edu.tr'`;
    expect(u).toBeTruthy();
    const zid = await approved(sql, dir, 'zeynep.demir@ogr.balikesir.edu.tr', {
      ...validForm,
      fullName: 'Zeynep Demir',
      studentNo: '202213709003',
      email: 'zeynep.demir@ogr.balikesir.edu.tr',
    });
    const cookie = await login(app, COMMISSION);
    mailer.failNext = true;
    const r = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: { applicationIds: [zid] } });
    expect(r.statusCode).toBe(201);
    expect(r.json().status).toBe('hata');
    expect(r.json().error).toContain('reddedildi');

    const retry = await app.inject({ method: 'POST', url: `/api/bureau/dispatches/${r.json().id}/retry`, headers: { cookie } });
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().status).toBe('gonderildi');
    expect(retry.json().attempts).toBe(2);
    const last = mailer.sent.at(-1)!;
    expect(last.attachments.map((a) => a.filename)[1]).toBe('01_202213709003_Zeynep_Demir_EK-1.pdf');
  });
});

describe('gönderim sürerken sunucu kapanırsa', () => {
  it('açılışta e-postası çıkmamış gönderim silinir, belirsiz olan "hata" olur; çift deneme tek e-posta gönderir', async () => {
    const mailer = new FakeMailer();
    const { app, sql } = await setup({ mailer, today: '2026-06-20' });
    const { recoverDispatches } = await import('../src/mail/bureau.js');
    const dir = await mkdtemp(path.join(tmpdir(), 'staj-yarim-'));
    await approved(sql, dir, AYSE, validForm);
    await approved(sql, dir, MEHMET, mehmetForm);
    const cookie = await login(app, COMMISSION);
    const pending = async () => (await app.inject({ method: 'GET', url: '/api/bureau/pending', headers: { cookie } })).json().applications as { id: string }[];
    const [ilk, ikinci] = await pending();
    const gonder = (id: string) => app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: { applicationIds: [id] } });
    const a = (await gonder(ilk!.id)).json().id as string;
    const b = (await gonder(ikinci!.id)).json().id as string;
    await sql`UPDATE bureau_dispatches SET status = 'hazirlaniyor'`;
    await sql`UPDATE bureau_dispatches SET excel_path = NULL WHERE id = ${a}`;

    await recoverDispatches(sql);
    expect((await pending()).map((p) => p.id)).toEqual([ilk!.id]);
    const d = (await app.inject({ method: 'GET', url: `/api/bureau/dispatches/${b}`, headers: { cookie } })).json();
    expect(d).toMatchObject({ status: 'hata', error: expect.stringContaining('gitmiş olabilir') });

    const once = mailer.sent.length;
    const retry = () => app.inject({ method: 'POST', url: `/api/bureau/dispatches/${b}/retry`, headers: { cookie } });
    const r = await Promise.all([retry(), retry()]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    expect(mailer.sent.length).toBe(once + 1);
    await app.close();
    await sql.end();
  });
});

describe('SMTP yokken dosyaya kaydetme', () => {
  it('e-postayı ekleriyle .eml olarak yazar', async () => {
    const storage = await mkdtemp(path.join(tmpdir(), 'staj-outbox-'));
    const cfg = loadConfig({ NODE_ENV: 'test', STORAGE_DIR: storage } as NodeJS.ProcessEnv);
    const r = await new FileMailer(cfg).send({
      to: BUREAU,
      subject: 'Deneme listesi',
      text: 'Merhaba',
      attachments: [{ filename: 'liste.xlsx', content: Buffer.from('xlsx') }],
    });
    expect(r.transport).toBe('dosya');
    const eml = await readFile(r.emlPath!, 'utf8');
    expect(eml).toContain(`To: ${BUREAU}`);
    expect(eml).toContain('liste.xlsx');
  });
});

describe('sahte örnek veri', () => {
  it('geçerli TCKN ve IBAN üretir; örnek başvurular gönderime hazır', async () => {
    const { isValidIban, isValidTckn } = await import('@baun-staj/shared');
    const { fakeIban, fakeTckn, seedDemoApplications } = await import('../src/lib/demo-applications.js');
    expect(isValidTckn(fakeTckn('284519736'))).toBe(true);
    expect(isValidIban(fakeIban('0012300001234567890101'))).toBe(true);

    const { app, sql } = await setup();
    const storage = await mkdtemp(path.join(tmpdir(), 'staj-demo-'));
    expect(await seedDemoApplications(sql, storage)).toBe(3);
    expect(await seedDemoApplications(sql, storage)).toBe(0);
    const cookie = await login(app, COMMISSION);
    const p = await app.inject({ method: 'GET', url: '/api/bureau/pending', headers: { cookie } });
    const apps = p.json().applications as { hasEk1: boolean; hasEk3: boolean }[];
    expect(apps).toHaveLength(3);
    expect(apps.every((a) => a.hasEk1 && a.hasEk3)).toBe(true);

    // Diskte kaybolan örnek belgeleri yeniden çalıştırmada geri yazılır (canlıda 500'e yol açıyordu)
    const docs = await sql<{ storagePath: string }[]>`SELECT storage_path AS "storagePath" FROM application_documents`;
    await rm(docs[0]!.storagePath);
    expect(await seedDemoApplications(sql, storage)).toBe(0);
    for (const d of await sql<{ storagePath: string }[]>`SELECT storage_path AS "storagePath" FROM application_documents`) {
      await expect(access(d.storagePath)).resolves.toBeUndefined();
    }
    await app.close();
    await sql.end();
  });
});

describe('diskte bulunmayan belge', () => {
  it('indirmede anlaşılır 404, staj bürosu gönderiminde kimin dosyası olduğunu söyleyen 409 verir', async () => {
    const mailer = new FakeMailer();
    const { app, sql } = await setup({ mailer, today: '2026-06-20' });
    const dir = await mkdtemp(path.join(tmpdir(), 'staj-lost-'));
    const id = await approved(sql, dir, AYSE, validForm);
    await rm(path.join(dir, `${id}-ek1.pdf`));
    const cookie = await login(app, COMMISSION);

    const doc = await app.inject({ method: 'GET', url: `/api/applications/${id}/documents/ek1`, headers: { cookie } });
    expect(doc.statusCode).toBe(404);
    expect(doc.headers['content-type']).toContain('application/json');
    expect(doc.json().error).toContain('sunucuda bulunamadı');

    const r = await app.inject({ method: 'POST', url: '/api/bureau/dispatches', headers: { cookie }, payload: {} });
    expect(r.statusCode, r.body).toBe(409);
    expect(r.json().error).toContain('Ayşe Yılmaz');
    expect(mailer.sent).toHaveLength(0);
    const [n] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM bureau_dispatches`;
    expect(n!.n).toBe(0);
    await app.close();
    await sql.end();
  });
});
