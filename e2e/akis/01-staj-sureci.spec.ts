import { readdir, readFile } from 'node:fs/promises';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { belge, bekle, dosya, FORM, KISI, oturum, saat, storage } from './ortak';

/**
 * Bir stajın baştan sona hayatı, arayüzden: takvim onayı → başvuru → ön kontrol → komisyon → staj bürosu →
 * imzalı EK-1 → defter → sicil fişi → arşiv. Adımlar birbirine bağlıdır.
 */
test.describe.configure({ mode: 'serial' });

type Oturum = { page: Page; api: APIRequestContext; sorunlar: string[] };
let ayse: Oturum, komisyon: Oturum, danisman: Oturum, buro: Oturum;
let id = '';

test.beforeAll(async ({ browser }) => {
  [ayse, komisyon, danisman, buro] = await Promise.all([
    oturum(browser, 'ayse'),
    oturum(browser, 'komisyon'),
    oturum(browser, 'danisman'),
    oturum(browser, 'buro'),
  ]);
  await saat(komisyon.api, '2027-06-07');
});

test.afterEach(() => {
  expect([ayse, komisyon, danisman, buro].flatMap((o) => o.sorunlar.splice(0))).toEqual([]);
});

const yukle = (page: Page, kart: string, name: string) =>
  page.locator('ul.docs li').filter({ hasText: kart }).locator('input[type=file]').setInputFiles(belge(name));

const durum = (page: Page) => page.locator('.page-head .pill');
const basliklar = async (o: Oturum) => ((await bekle(await o.api.get('/api/notifications'), 200)) as { title: string }[]).map((n) => n.title);

test('komisyon 2026-2027 takvimini onaylar, başvuru penceresi açılır', async () => {
  const { page, api } = komisyon;
  await page.goto('/takvim');
  await page.getByRole('button', { name: /2026-2027/ }).first().click();
  await page.getByRole('button', { name: 'Tarihleri ve pencereleri onayla' }).click();
  await expect(page.getByText('Takvim onaylandı')).toBeVisible();
  const olaylar = (await bekle(await api.get('/api/meta/calendar'), 200)) as { kind: string; start: string; end: string }[];
  expect(olaylar).toContainEqual(expect.objectContaining({ kind: 'staj_basvuru_yaz', start: '2027-06-01', end: '2027-07-03' }));
});

test('öğrenci başvuru formunu doldurur; bitiş tarihi 15 Temmuz atlanarak hesaplanır', async () => {
  const { page } = ayse;
  await page.goto('/basvurular/yeni');
  await page.getByLabel('T.C. Kimlik No').fill(FORM.nationalId);
  await page.getByLabel('Doğum tarihi').fill(FORM.birthDate);
  await page.getByLabel('Cep telefonu').fill(FORM.phone);
  await page.getByLabel('İşyeri adı').fill(FORM.companyName);
  await page.getByLabel(/^Başlangıç/).fill(FORM.startDate);
  await page.getByRole('button', { name: 'Gün sayısına göre hesapla' }).click();
  await expect(page.getByLabel(/^Bitiş/)).toHaveValue(FORM.endDate);
  await expect(page.locator('.preview')).toContainText('20 iş günü');
  await expect(page.locator('.preview')).toContainText('15.07.2027');
  await page.getByLabel(/açık rıza/).check();
  await page.getByRole('button', { name: /Devam et/ }).click();
  await expect(page).toHaveURL(/\/basvurular\/[0-9a-f-]{36}$/);
  id = page.url().split('/').pop()!;
  await expect(durum(page)).toHaveText('Taslak');
});

test('eksik evrak ön kontrolde geri çevrilir, gerekçesi yazar', async () => {
  const { page } = ayse;
  await page.getByRole('button', { name: 'Ön kontrole gönder' }).click();
  await expect(page).toHaveURL(/\/basvurular$/);
  await expect.poll(() => basliklar(ayse)).toContain('Başvurunuz ön kontrolde geri çevrildi');
  await page.goto(`/basvurular/${id}`);
  await expect(durum(page)).toHaveText('Ön kontrolde geri çevrildi');
  await expect(page.locator('main')).toContainText('EK-1 Zorunlu Staj Kabul Formu (Yaz), EK-3');
});

test('bilgisayarda üretilmiş EK-1 ıslak imza sayılmaz', async () => {
  const { page } = ayse;
  await yukle(page, 'EK-1', 'ek1-dijital.pdf');
  await expect(page.locator('ul.docs')).toContainText('ek1-dijital.pdf');
  await yukle(page, 'EK-3', 'ek3.xlsx');
  await expect(page.locator('ul.docs')).toContainText('ek3.xlsx');
  await page.getByRole('button', { name: 'Ön kontrole gönder' }).click();
  await expect(page).toHaveURL(/\/basvurular$/);
  await expect.poll(async () => (await bekle(await ayse.api.get(`/api/applications/${id}`), 200)).status).toBe('ai_geri_cevirdi');
  await page.goto(`/basvurular/${id}`);
  await expect(page.locator('main')).toContainText('taranmış bir kâğıt değil');
});

test('evrak düzeltilince ön kontrol geçer; AI kabul etmez, komisyona düşer', async () => {
  const { page, api } = ayse;
  await yukle(page, 'EK-1', 'ek1.pdf');
  await expect(page.locator('ul.docs')).toContainText('ek1.pdf');
  await page.getByRole('button', { name: 'Ön kontrole gönder' }).click();
  await expect(page).toHaveURL(/\/basvurular$/);
  await expect.poll(async () => (await bekle(await api.get(`/api/applications/${id}`), 200)).status).toBe('komisyon_bekliyor');
  expect(await basliklar(komisyon)).toContain('Yeni staj başvurusu');
  // Komisyondayken öğrenci artık değiştiremez
  await bekle(await api.put(`/api/applications/${id}`, { data: { form: FORM } }), 409);
  await bekle(await api.post(`/api/applications/${id}/documents/ek1`, dosya('x.pdf', await readFile(belge('ek1.pdf')))), 409);
});

test('danışman başvuruyu görür ama karar veremez', async () => {
  const { page, api } = danisman;
  await page.goto(`/basvurular/${id}`);
  await expect(page.locator('h1')).toContainText(FORM.companyName);
  await expect(page.getByRole('button', { name: 'Onayla' })).toHaveCount(0);
  await bekle(await api.post(`/api/applications/${id}/decision`, { data: { decision: 'onayla' } }), 403);
});

test('komisyon düzeltme ister, öğrenci yeniden gönderir, komisyon onaylar', async () => {
  const { page } = komisyon;
  await page.goto(`/basvurular/${id}`);
  await page.getByPlaceholder(/Not \(ret/).fill('İşyeri adresi okunmuyor, yeniden tarayın.');
  await page.getByRole('button', { name: 'Düzeltme iste' }).click();
  await expect(durum(page)).toHaveText('Komisyon düzeltme istedi');

  await ayse.page.goto(`/basvurular/${id}`);
  await expect(ayse.page.locator('main')).toContainText('yeniden tarayın');
  await yukle(ayse.page, 'EK-1', 'ek1.pdf');
  await ayse.page.getByRole('button', { name: 'Ön kontrole gönder' }).click();
  await expect.poll(async () => (await bekle(await ayse.api.get(`/api/applications/${id}`), 200)).status).toBe('komisyon_bekliyor');

  await page.reload();
  await page.getByRole('button', { name: 'Onayla' }).click();
  await expect(durum(page)).toHaveText('Komisyon onayladı');
  expect(await basliklar(ayse)).toContain('Başvurunuz: Komisyon onayladı');
});

test('komisyon onaylı başvuruyu staj bürosuna gönderir; Excel ve EK-1 eki doğrudur', async () => {
  const { page, api } = komisyon;
  await page.goto('/gonderimler');
  await expect(page.locator('table').first()).toContainText('Ayşe Yılmaz');
  page.once('dialog', (d) => void d.accept());
  await page.locator('button.btn.primary').filter({ hasText: /gönder/i }).click();
  await expect(page).toHaveURL(/\/gonderimler\/[0-9a-f-]{36}$/);
  const did = page.url().split('/').pop()!;
  await expect(page.locator('main')).toContainText('buro@ornek.invalid');

  const xlsx = await api.get(`/api/bureau/dispatches/${did}/excel`);
  expect(xlsx.status()).toBe(200);
  expect((await xlsx.body()).subarray(0, 2).toString()).toBe('PK');
  const eml = (await bekle(await api.get(`/api/bureau/dispatches/${did}/eml`), 200)) as string;
  expect(eml).toContain('202113709001_Ayse_Yilmaz_EK-1.pdf');
  // Aynı başvuru ikinci kez gitmez
  await bekle(await api.post('/api/bureau/dispatches', { data: { applicationIds: [id] } }), 409);
  expect(await basliklar(buro)).toContain('Yeni staj listesi');
  expect(await basliklar(ayse)).toContain('Başvurunuz staj bürosuna iletildi');
});

test('staj bürosu imzalı EK-1 yükler, öğrenci indirir ve e-postası hazırlanır', async () => {
  const { page } = buro;
  await page.goto(`/basvurular/${id}`);
  await page.locator('label').filter({ hasText: 'İmzalı EK-1 yükle' }).locator('input').setInputFiles(belge('ek1.pdf'));
  await expect(page.getByText(/tarihinde yüklendi/)).toBeVisible();
  const indirilen = await ayse.api.get(`/api/applications/${id}/signed-ek1`);
  expect(indirilen.status()).toBe(200);
  expect((await indirilen.body()).equals(await readFile(belge('ek1.pdf')))).toBe(true);
  const postalar = await readdir(storage('outbox'));
  const icerik = await Promise.all(postalar.map((f) => readFile(storage('outbox', f), 'utf8')));
  expect(icerik.some((e) => e.includes(`To: ${KISI.ayse}`))).toBe(true);
});

test('defter staj bitmeden yüklenemez', async () => {
  const defter = dosya('defter.pdf', await readFile(belge('defter.pdf')));
  await bekle(await ayse.api.post(`/api/applications/${id}/logbook`, defter), 409);
});

test('staj bitince eksik defter uyarı alır, komisyon düzeltme ister, tam defter kabul edilir', async () => {
  await saat(komisyon.api, '2027-08-16');
  const { page } = ayse;
  const defterKutusu = page.locator('label').filter({ hasText: /Defteri (yeniden )?yükle/ }).locator('input');
  await page.goto(`/basvurular/${id}`);
  await defterKutusu.setInputFiles(belge('defter-eksik.pdf'));
  await expect(page.getByRole('heading', { name: 'Defter ön incelemesi' })).toBeVisible();
  await expect(page.locator('.stats')).toContainText('15');
  await expect(page.locator('main')).toContainText('D03');

  await komisyon.page.goto(`/basvurular/${id}`);
  await komisyon.page.getByPlaceholder(/Not \(ret/).fill('Son beş günün kaydı yok.');
  await komisyon.page.getByRole('button', { name: 'Düzeltme iste' }).click();
  await expect(komisyon.page.locator('main')).toContainText('Son beş günün kaydı yok.');

  await page.reload();
  await defterKutusu.setInputFiles(belge('defter.pdf'));
  await expect(page.locator('main')).toContainText('2. sürüm');
  // İnceleme arka planda biter, sayfa kendini yeniler
  await expect(page.locator('.stats')).toContainText('20');
  await expect(page.locator('main')).not.toContainText('D03');

  // Komisyonun ekranı hâlâ ilk sürümü gösteriyorsa karar, görmediği ikinci sürüme işlenmez
  await bekle(await komisyon.api.post(`/api/applications/${id}/logbook/decision`, { data: { decision: 'kabul', version: 1 } }), 409);
  await komisyon.page.reload();
  await komisyon.page.getByRole('button', { name: 'Kabul et (20 gün)' }).click();
  await expect(komisyon.page.locator('main')).toContainText('20 / 20 iş günü');
  expect(await basliklar(ayse)).toContain('Staj defteri: Defter kabul edildi');
});

test('komisyon sicil fişini yükler; öğrenci yalnız ulaştığını görür', async () => {
  const { page } = komisyon;
  await page.getByRole('button', { name: /Zarfı açtım/ }).click();
  await page.locator('.evaluation-form input[type=file]').setInputFiles(belge('sicil.pdf'));
  await page.getByRole('button', { name: 'Yükle ve AI ile incele' }).click();
  await expect(page.getByRole('heading', { name: 'AI incelemesi' })).toBeVisible();

  const gorulen = await bekle(await ayse.api.get(`/api/applications/${id}/logbook`), 200);
  expect(Object.keys(gorulen.evaluationForm)).toEqual(['receivedOn']);
  await bekle(await ayse.api.get(`/api/applications/${id}/evaluation-form/file`), 403);
  await bekle(await danisman.api.get(`/api/applications/${id}/evaluation-form/file`), 403);
});

test('staj arşivde tamamlanmış görünür; dışa aktarımlarda kişisel veri yoktur', async () => {
  const { page, api } = komisyon;
  await page.goto('/arsiv');
  await expect(page.locator('table')).toContainText('Ayşe Yılmaz');
  await expect(page.locator('table')).toContainText('20 / 20');

  const arsiv = (await bekle(await api.get('/api/archive.csv'), 200)) as string;
  const liste = (await bekle(await api.get('/api/exports/applications.csv'), 200)) as string;
  await page.goto('/basvurular');
  await page.locator('.page-head select').selectOption(''); // varsayılan süzgeç yalnız bekleyenleri aktarır
  await page.getByRole('button', { name: "Google Sheets'e aktar" }).click();
  await expect(page.getByText(/başvuru hazırlandı/)).toBeVisible();
  const tablolar = await readdir(storage('sheets-outbox'));
  const sheets = await readFile(storage('sheets-outbox', tablolar[0]!), 'utf8');
  for (const [ad, metin] of Object.entries({ arsiv, liste, sheets })) {
    expect(metin, ad).toContain('Ayşe Yılmaz');
    for (const gizli of [FORM.nationalId, FORM.phone, FORM.birthDate, '12.04.2003']) expect(metin, `${ad}: ${gizli}`).not.toContain(gizli);
  }
});
