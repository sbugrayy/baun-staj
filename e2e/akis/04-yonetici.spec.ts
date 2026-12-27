import { readdir, readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { belge, KISI, oturum, storage } from './ortak';

const PAROLA = 'mavi-kapı-1937-deniz';

/** Deneme modunda diske yazılan e-postalardan bu kişiye giden sonuncusundaki bağlantı. */
async function epostadakiBaglanti(alici: string): Promise<string> {
  let url = '';
  await expect
    .poll(async () => {
      const dosyalar = (await readdir(storage('outbox')).catch(() => [])).filter((f) => f.endsWith('.eml')).sort();
      for (const f of dosyalar) {
        const eml = await readFile(storage('outbox', f), 'utf8');
        if (!eml.includes(`To: ${alici}`)) continue;
        const metin = eml.replace(/=\r?\n/g, '').replace(/=3D/g, '=');
        url = metin.match(/http:\/\/localhost:\d+\/(?:kayit|parola)#[\w-]+/)?.[0] ?? url;
      }
      return url;
    })
    .not.toBe('');
  return url;
}

async function parolaBelirle(page: Page, url: string) {
  await page.goto(url);
  await page.getByLabel('Yeni parola', { exact: true }).fill(PAROLA);
  await page.getByLabel('Yeni parola (tekrar)').fill(PAROLA);
  await page.getByRole('button', { name: 'Parolayı kaydet ve gir' }).click();
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeVisible();
}

test('yönetici bağlantıyla parola belirler, paneli görür, hesap açar; kişi parolayla girer; hesap kapanınca çıkar', async ({ browser }) => {
  const yonetici = await (await browser.newContext()).newPage();
  await parolaBelirle(yonetici, await readFile(belge('yonetici-baglantisi.txt'), 'utf8'));
  await expect(yonetici.getByRole('heading', { name: 'Yönetim' })).toBeVisible();

  // Komisyonun bütün sayfaları yöneticiye açık
  for (const yol of ['/basvurular', '/defterler', '/arsiv', '/takvim', '/gonderimler', '/ornek-belgeler', '/asistan/bilgi-tabani']) {
    await yonetici.goto(yol);
    await expect(yonetici.locator('main h1').first(), yol).toBeVisible();
    await expect(yonetici.locator('main'), yol).not.toContainText('Sayfa bulunamadı');
  }

  await yonetici.goto('/yonetim');
  await yonetici.getByRole('button', { name: 'Davet et' }).click();
  await yonetici.getByLabel('Ad soyad').fill('Yeni Komisyon Üyesi');
  await yonetici.getByLabel('E-posta').fill('yeni.uye@ornek.com');
  await yonetici.locator('form').getByLabel('Rol').selectOption('komisyon');
  await yonetici.getByRole('button', { name: 'Hesabı aç ve davet gönder' }).click();
  await expect(yonetici.getByRole('status')).toContainText('davet e-postası gönderildi');
  const baglanti = await yonetici.getByLabel('Parola bağlantısı').inputValue();
  expect(await epostadakiBaglanti('yeni.uye@ornek.com')).toBe(baglanti);

  const uye = await (await browser.newContext()).newPage();
  await parolaBelirle(uye, baglanti);
  await expect(uye.getByRole('link', { name: 'Yönetim' })).toHaveCount(0);
  await uye.goto('/yonetim');
  await expect(uye.locator('main')).toContainText('Sayfa bulunamadı');

  // Çıkıp e-posta ve parolayla yeniden girer
  await uye.getByRole('button', { name: 'Çıkış' }).click();
  await uye.getByLabel('E-posta').fill('yeni.uye@ornek.com');
  await uye.getByLabel('Parola').fill('yanlış-parola');
  await uye.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(uye.getByRole('alert')).toHaveText('E-posta ya da parola hatalı');
  await uye.getByLabel('Parola').fill(PAROLA);
  await uye.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(uye.getByRole('button', { name: 'Çıkış' })).toBeVisible();

  await yonetici.getByRole('row', { name: /Yeni Komisyon Üyesi/ }).getByRole('button', { name: 'Kapat' }).click();
  await expect(yonetici.getByRole('row', { name: /Yeni Komisyon Üyesi/ })).toContainText('Kapalı');
  await uye.reload();
  await expect(uye.getByLabel('Parola')).toBeVisible();

  // Kullanılmış bağlantı bir daha açılmaz
  await uye.goto(baglanti);
  await expect(uye.getByRole('alert')).toContainText('Bağlantı geçersiz');
});

test('öğrenci okul e-postasıyla kaydolur, parolasını unutunca e-postayla yeniler', async ({ browser }) => {
  const no = '202413709911';
  const eposta = `${no}@baun.edu.tr`;
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Öğrenci kaydı' }).click();
  await page.getByLabel('E-posta').fill('202412345001@baun.edu.tr');
  await page.getByRole('button', { name: 'Kayıt bağlantısı gönder' }).click();
  await expect(page.getByRole('alert')).toContainText('13709');
  await page.getByLabel('E-posta').fill(eposta);
  await page.getByRole('button', { name: 'Kayıt bağlantısı gönder' }).click();
  await expect(page.getByRole('status')).toContainText('spam');

  const kayit = await epostadakiBaglanti(eposta);
  await page.goto(kayit);
  await page.getByLabel('Ad soyad').fill('Deniz Örnek');
  await page.getByLabel('Yeni parola', { exact: true }).fill(PAROLA);
  await page.getByLabel('Yeni parola (tekrar)').fill(PAROLA);
  await page.getByRole('button', { name: 'Kaydı tamamla ve gir' }).click();
  await expect(page.getByRole('link', { name: 'Deniz Örnek' })).toBeVisible();
  await expect(page).toHaveURL(/\/basvurular$/);

  await page.getByRole('button', { name: 'Çıkış' }).click();
  await page.getByLabel('E-posta').fill(eposta);
  await page.getByRole('button', { name: 'Parolamı unuttum' }).click();
  await expect(page.getByLabel('E-posta')).toHaveValue(eposta);
  await page.getByRole('button', { name: 'Parola bağlantısı gönder' }).click();
  await expect(page.getByRole('status')).toContainText('1 saat');
  await expect.poll(() => epostadakiBaglanti(eposta)).toContain('/parola#');
  await parolaBelirle(page, await epostadakiBaglanti(eposta));

  await page.goto(kayit);
  await expect(page.getByRole('alert')).toContainText('geçersiz');
});

test('öğrenci kendi e-postasıyla kaydolur, numarasını son adımda yazar', async ({ browser }) => {
  const eposta = 'kendi.adresi@ornek.com';
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Öğrenci kaydı' }).click();
  await page.getByLabel('E-posta').fill(eposta);
  await page.getByRole('button', { name: 'Kayıt bağlantısı gönder' }).click();
  await expect(page.getByRole('status')).toContainText(eposta);
  await page.goto(await epostadakiBaglanti(eposta));
  await page.getByLabel('Ad soyad').fill('Ece Örnek');
  await page.getByLabel('Öğrenci numarası').fill('202113709001');
  await page.getByLabel('Yeni parola', { exact: true }).fill(PAROLA);
  await page.getByLabel('Yeni parola (tekrar)').fill(PAROLA);
  await page.getByRole('button', { name: 'Kaydı tamamla ve gir' }).click();
  await expect(page.getByRole('alert')).toContainText('başka bir hesapta kayıtlı');
  await page.getByLabel('Öğrenci numarası').fill('202413709912');
  await page.getByRole('button', { name: 'Kaydı tamamla ve gir' }).click();
  await expect(page.getByRole('link', { name: 'Ece Örnek' })).toBeVisible();
});

test('oturum anahtarı başka tarayıcıda da kullanılamaz hale gelir: çıkış sunucuda biter', async ({ browser }) => {
  const { page } = await oturum(browser, 'komisyon');
  const cookies = await page.context().cookies();
  await page.goto('/');
  await page.getByRole('button', { name: 'Çıkış' }).click();
  await expect(page.getByRole('button', { name: KISI.komisyon })).toBeVisible();
  const eski = await browser.newContext();
  await eski.addCookies(cookies);
  expect((await eski.request.get('/api/applications')).status()).toBe(401);
});
