import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { belge, KISI, oturum } from './ortak';

const PAROLA = 'mavi-kapı-1937-deniz';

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
  await yonetici.getByRole('button', { name: 'Yeni kullanıcı' }).click();
  await yonetici.getByLabel('Ad soyad').fill('Yeni Komisyon Üyesi');
  await yonetici.getByLabel('E-posta').fill('yeni.uye@ornek.com');
  await yonetici.locator('form').getByLabel('Rol').selectOption('komisyon');
  await yonetici.getByRole('button', { name: 'Hesabı aç ve bağlantı üret' }).click();
  const baglanti = await yonetici.getByLabel('Parola bağlantısı').inputValue();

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
