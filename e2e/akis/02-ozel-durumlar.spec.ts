import { readFile } from 'node:fs/promises';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { basvuruAc, bekle, belge, dosya, FORM, KISI, onKontrol, oturum, saat, storage } from './ortak';

/** Mutlu yol dışındakiler: ısrar, ret, mazeretli defter, eşzamanlı istekler, bozuk dosyalar ve yan modüller. */
type Oturum = { page: Page; api: APIRequestContext; sorunlar: string[] };
let elif: Oturum, mehmet: Oturum, komisyon: Oturum;

const elifForm = { ...FORM, fullName: 'Elif Şahin', studentNo: '202313709005', email: KISI.elif };
const mehmetForm = { ...FORM, fullName: 'Mehmet Kaya', studentNo: '202113709002', email: KISI.mehmet };

test.beforeAll(async ({ browser }) => {
  [elif, mehmet, komisyon] = await Promise.all([oturum(browser, 'elif'), oturum(browser, 'mehmet'), oturum(browser, 'komisyon')]);
  await saat(komisyon.api, '2027-06-07');
});
test.afterEach(() => {
  expect([elif, mehmet, komisyon].flatMap((o) => o.sorunlar.splice(0))).toEqual([]);
});

const gerekce = 'İşyeri evrakı kargoda, komisyona elden teslim edeceğim.';

/** Evraksız başvuruyu ısrarla komisyona düşürür. */
async function israrli(o: Oturum, form: object) {
  const id = await basvuruAc(o.api, form);
  expect((await onKontrol(o.api, id)).status).toBe('ai_geri_cevirdi');
  await bekle(await o.api.post(`/api/applications/${id}/insist`, { data: { reason: gerekce } }), 200);
  return id;
}

test('öğrenci ısrar eder, komisyon gerekçeyi görür ve reddeder', async () => {
  const id = await basvuruAc(elif.api, elifForm);
  await onKontrol(elif.api, id);
  await bekle(await elif.api.post(`/api/applications/${id}/insist`, { data: { reason: 'kısa' } }), 400);
  await elif.page.goto(`/basvurular/${id}`);
  await elif.page.getByPlaceholder(/Gerekçeniz/).fill(gerekce);
  await elif.page.getByRole('button', { name: 'Gerekçeyle komisyona gönder' }).click();
  await expect(elif.page.locator('.page-head .pill')).toHaveText('Komisyon onayı bekliyor');

  await komisyon.page.goto(`/basvurular/${id}`);
  await expect(komisyon.page.locator('main')).toContainText(gerekce);
  await bekle(await komisyon.api.post(`/api/applications/${id}/decision`, { data: { decision: 'reddet' } }), 400);
  await komisyon.page.getByPlaceholder(/Not \(ret/).fill('Zorunlu evrak teslim edilmedi.');
  await komisyon.page.getByRole('button', { name: 'Reddet' }).click();
  await expect(komisyon.page.locator('.page-head .pill')).toHaveText('Komisyon reddetti');
  await bekle(await elif.api.post(`/api/applications/${id}/submit`), 409);
});

test('öğrenci taslağını siler, komisyondaki başvurusunu geri çeker', async () => {
  const { page, api } = elif;
  const taslak = await basvuruAc(api, elifForm);
  await page.goto(`/basvurular/${taslak}`);
  await page.getByRole('button', { name: 'Başvuruyu sil' }).click();
  await page.getByRole('button', { name: 'Evet, kalıcı sil' }).click();
  await expect(page.locator('.flash')).toContainText('silindi');
  await bekle(await api.get(`/api/applications/${taslak}`), 404);

  const id = await israrli(elif, elifForm);
  await page.goto(`/basvurular/${id}`);
  await page.getByRole('button', { name: 'Başvuruyu geri çek' }).click();
  await page.getByLabel(/^Neden/).fill('Başka işyeri buldum');
  await page.getByRole('button', { name: 'Evet, geri çek' }).click();
  await expect(page.locator('.flash')).toContainText('geri çekildi');
  await page.goto(`/basvurular/${id}`);
  await expect(page.locator('.page-head .pill')).toHaveText('Öğrenci geri çekti');
  await expect(page.getByRole('button', { name: 'Başvuruyu geri çek' })).toHaveCount(0);

  await komisyon.page.goto(`/basvurular/${id}`);
  await expect(komisyon.page.locator('main')).toContainText('Başka işyeri buldum');
  await expect(komisyon.page.getByRole('button', { name: 'Onayla' })).toHaveCount(0);
});

test('komisyon başvuruyu gerekçe ve öğrenci numarasıyla kalıcı siler', async () => {
  const id = await israrli(elif, elifForm);
  const { page } = komisyon;
  await page.goto(`/basvurular/${id}`);
  await page.getByRole('button', { name: 'Başvuruyu kalıcı sil' }).click();
  const onay = page.getByRole('button', { name: 'Evet, kalıcı sil' });
  await page.getByLabel('Silme nedeni').fill('Deneme kaydı');
  await page.getByLabel(/öğrenci numarasını yazın/).fill('123');
  await expect(onay).toBeDisabled();
  await page.getByLabel(/öğrenci numarasını yazın/).fill(elifForm.studentNo);
  await onay.click();
  await expect(page.locator('.flash')).toContainText('silindi');
  await bekle(await elif.api.get(`/api/applications/${id}`), 404);
  await elif.page.goto('/bildirimler');
  await expect(elif.page.locator('main')).toContainText('Deneme kaydı');
});

test('iki komisyon üyesi aynı anda karar verirse yalnız biri geçer', async ({ browser }) => {
  const digeri = await oturum(browser, 'komisyon');
  // Yarış tek denemede çıkmayabilir
  for (let i = 0; i < 5; i++) {
    const id = await israrli(elif, elifForm);
    const [a, b] = await Promise.all([
      komisyon.api.post(`/api/applications/${id}/decision`, { data: { decision: 'onayla' } }),
      digeri.api.post(`/api/applications/${id}/decision`, { data: { decision: 'reddet', note: 'Uygun değil.' } }),
    ]);
    expect([a.status(), b.status()].sort()).toEqual([200, 409]);
    const { events } = await bekle(await komisyon.api.get(`/api/applications/${id}`), 200);
    expect(events.filter((e: { type: string }) => e.type.startsWith('komisyon_'))).toHaveLength(1);
  }
});

test('aynı anda iki kez ön kontrole gönderilen başvuru bir kez incelenir', async () => {
  const id = await basvuruAc(elif.api, elifForm);
  const yanit = await Promise.all([1, 2, 3].map(() => elif.api.post(`/api/applications/${id}/submit`)));
  expect(yanit.map((r) => r.status()).sort()).toEqual([202, 409, 409]);
});

test('defter süresi geçince yükleme kapanır, komisyon mazeretle açar', async () => {
  const id = await israrli(mehmet, mehmetForm);
  await bekle(await komisyon.api.post(`/api/applications/${id}/decision`, { data: { decision: 'onayla' } }), 200);
  const defter = dosya('defter.pdf', await readFile(belge('defter.pdf')));

  await saat(komisyon.api, '2027-11-01');
  const red = await bekle(await mehmet.api.post(`/api/applications/${id}/logbook`, defter), 409);
  expect(red.error).toContain('31.10.2027');
  await mehmet.page.goto(`/basvurular/${id}`);
  await expect(mehmet.page.locator('main')).toContainText('son teslim tarihi 31.10.2027 geçti');

  await komisyon.page.goto(`/basvurular/${id}`);
  await komisyon.page.getByLabel('Yeni son teslim').fill('2027-11-15');
  await komisyon.page.getByLabel('Mazeret').fill('Sağlık raporu sundu');
  await komisyon.page.getByRole('button', { name: 'Süreyi uzat' }).click();
  await expect(komisyon.page.locator('main')).toContainText('15.11.2027');
  await bekle(await mehmet.api.post(`/api/applications/${id}/logbook`, defter), 201);
  await saat(komisyon.api, '2027-06-07');
});

test('bozuk ve yanlış türde dosyalar anlaşılır Türkçe hatayla döner, 500 vermez', async () => {
  const id = await basvuruAc(elif.api, elifForm);
  const url = (k: string) => `/api/applications/${id}/documents/${k}`;
  await bekle(await elif.api.post(url('ek1'), dosya('ek1.pdf', Buffer.from('bu bir pdf değil'))), 415);
  await bekle(await elif.api.post(url('ek1'), dosya('bos.pdf', Buffer.alloc(0))), 415);
  await bekle(await elif.api.post(url('ek3'), dosya('ek3.xlsx', await readFile(belge('ek1.pdf')))), 415);
  const buyuk = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024)]);
  const r = await bekle(await elif.api.post(url('ek1'), dosya('buyuk.pdf', buyuk)), 413);
  expect(r.error).toMatch(/10 MB/);
  const dosyasiz = await bekle(await elif.api.post(url('ek1'), { data: {} }), 400);
  expect(dosyasiz.error).toMatch(/[Dd]osya/);
  // Uzantısı doğru, içi bozuk belgeler: ön kontrol düşmez, sorunu söyler
  await bekle(await elif.api.post(url('ek1'), dosya('bozuk.pdf', Buffer.from('%PDF-1.4\nbozuk'))), 201);
  await bekle(await elif.api.post(url('ek3'), dosya('bozuk.xlsx', Buffer.from('PK\x03\x04bozuk'))), 201);
  const sonuc = await onKontrol(elif.api, id);
  expect(sonuc.status).toBe('ai_geri_cevirdi');
  expect(JSON.stringify(sonuc.lastCheck)).toContain('EK-3 dosyası açılamadı');
});

test('geçersiz istekler 500 yerine 4xx döner', async () => {
  const yeni = (form: object) => elif.api.post('/api/applications', { data: { form: { ...elifForm, ...form }, kvkkConsent: true } });
  await bekle(await yeni({ startDate: '2027-02-30' }), 400);
  await bekle(await yeni({ endDate: '9999-12-31' }), 400);
  await bekle(await yeni({ startDate: '2027-08-09', endDate: '2027-07-12' }), 400);
  await bekle(await yeni({ declaredDays: 0 }), 400);
  await bekle(await elif.api.post('/api/applications', { data: { form: elifForm, kvkkConsent: false } }), 400);
  await bekle(await elif.api.get('/api/applications/kotu-id'), 400);
  await bekle(await elif.api.get('/api/applications/00000000-0000-4000-8000-000000000000'), 404);
  await bekle(await elif.api.post('/api/applications', { headers: { 'content-type': 'application/json' }, data: '{bozuk' }), 400);
  await bekle(await elif.api.get('/api/meta/workdays?start=2027-07-12&end=9999-12-31'), 400);
  await bekle(await elif.api.get('/api/meta/workdays?start=2027-02-30&end=2027-03-10'), 400);
  const yok = await bekle(await elif.api.get('/api/boyle-bir-uc-yok'), 404);
  expect(yok.error).toMatch(/bulunamadı/);
});

test("Excel formülü içeren işyeri adı CSV'de formül olarak çalışmaz", async () => {
  await israrli(elif, { ...elifForm, companyName: '=HYPERLINK("http://ornek.invalid";"tıkla")' });
  const csv = (await bekle(await komisyon.api.get('/api/exports/applications.csv'), 200)) as string;
  expect(csv).toContain('HYPERLINK');
  expect(csv).not.toMatch(/(^|;)"?=HYPERLINK/m);
});

test('asistan komisyonun eklediği cevabı kullanır ve tarihi kodla hesaplar', async () => {
  const soru = 'Kampüs kütüphanesinde staj yapılabilir mi?';
  const { id } = await bekle(
    await komisyon.api.post('/api/admin/assistant/faq', { data: { question: soru, answer: 'Evet, bilgi işlem birimi kabul ederse yapılabilir.' } }),
    200,
  );
  const cevap = await bekle(await elif.api.post('/api/assistant/ask', { data: { question: soru } }), 200);
  expect(JSON.stringify(cevap)).toContain('bilgi işlem birimi kabul ederse');
  await bekle(await komisyon.api.delete(`/api/admin/assistant/faq/${id}`), 200);
  const tarih = await bekle(await elif.api.post('/api/assistant/ask', { data: { question: '12 Temmuz 2027 pazartesi başlarsam 20 iş günü ne zaman biter?' } }), 200);
  expect(JSON.stringify(tarih)).toMatch(/09\.08\.2027|9 Ağustos 2027/);
});

test('Telegram bağlanır, bildirim kuyruktan iletilir, bağlantı kaldırılır', async () => {
  const { page } = elif;
  await page.goto('/bildirimler');
  await page.getByRole('button', { name: "Telegram'ı bağla" }).click();
  await page.getByRole('button', { name: 'Bağlanmayı benzet' }).click();
  await page.getByRole('button', { name: 'Deneme mesajı gönder' }).click();
  await expect.poll(() => readFile(storage('telegram-outbox.jsonl'), 'utf8').catch(() => '')).toContain('Telegram bağlantı testi');
  await page.getByRole('button', { name: 'Bağlantıyı kaldır' }).click();
  await expect(page.getByRole('button', { name: "Telegram'ı bağla" })).toBeVisible();
});

test('komisyon örnek belge yükler; üretilen sahte PDF gerçek adı içermez', async () => {
  const t = await bekle(
    await komisyon.api.post('/api/sample-templates', {
      multipart: { kind: 'defter', file: { name: 'gercek-ad.pdf', mimeType: 'application/pdf', buffer: await readFile(belge('defter.pdf')) } },
    }),
    200,
  );
  expect(JSON.stringify(t)).not.toMatch(/Ayşe Yılmaz|202113709001|gercek-ad/);
  const pdf = await komisyon.api.get(`/api/sample-templates/${t.id}/file?variant=dijital`);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  await bekle(await komisyon.api.delete(`/api/sample-templates/${t.id}`), 200);
  await bekle(await komisyon.api.get(`/api/sample-templates/${t.id}/file`), 404);
});
