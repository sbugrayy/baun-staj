import { expect, type Page, test } from '@playwright/test';

/**
 * Telefon, tablet ve dizüstü genişliğinde hiçbir sayfa yana taşmamalı; menü ve açılış sayfası her boyda çalışmalı.
 * Veri yazmaz. Uygulama içi sayfalar parolasız (mock) giriş ya da E2E_PAROLA ister.
 */

const SIZES = [
  { name: 'telefon', width: 360, height: 740 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'dizüstü', width: 1100, height: 760 },
];

const ROLES: Record<string, string[]> = {
  'can.ozturk@ogr.balikesir.edu.tr': ['/basvurular', '/basvurular/yeni', '/evrak', '/bildirimler', '/hesap'],
  'komisyon@balikesir.edu.tr': [
    '/basvurular',
    '/takvim',
    '/defterler',
    '/arsiv',
    '/gonderimler',
    '/ornek-belgeler',
    '/evrak',
    '/asistan/bilgi-tabani',
    '/bildirimler',
  ],
};

async function login(page: Page, email: string) {
  const { mode } = await (await page.request.get('/api/auth/config')).json();
  const parola = process.env.E2E_PAROLA;
  test.skip(mode !== 'mock' && !parola, 'parolalı giriş: E2E_PAROLA verilmedi');
  await page.goto('/');
  if (mode === 'mock') {
    await page.getByRole('button', { name: email }).click();
  } else {
    await page.getByLabel('E-posta').fill(email);
    await page.getByLabel('Parola').fill(parola!);
    await page.getByRole('button', { name: 'Giriş yap' }).click();
  }
  await expect(page.locator('.shell')).toBeVisible();
}

/** Yana taşma varsa taşan ilk öğeleri döndürür. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width) return [];
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.getBoundingClientRect().right > width + 1)
      .slice(0, 5)
      .map((e) => `${e.tagName}.${e.className}`);
  });

for (const size of SIZES) {
  for (const [email, pages] of Object.entries(ROLES)) {
    test(`${size.name}: ${email.split('@')[0]} sayfaları yana taşmaz`, async ({ page }) => {
      await page.setViewportSize(size);
      await login(page, email);
      for (const p of pages) {
        await page.goto(p);
        await expect(page.locator('main h1').first(), p).toBeVisible();
        await page.waitForLoadState('networkidle');
        expect(await overflow(page), p).toEqual([]);
      }
      // Bir başvurunun ayrıntısı: en çok bölümü olan sayfa
      await page.goto(email.startsWith('komisyon') ? '/arsiv' : '/basvurular');
      await page.locator('table a[href^="/basvurular/"]').last().click();
      await expect(page.getByRole('heading', { name: 'Başvuru bilgileri' })).toBeVisible();
      expect(await overflow(page), 'başvuru ayrıntısı').toEqual([]);
    });
  }
}

for (const size of [SIZES[0]!, SIZES[2]!]) {
  test(`${size.name}: açılış sayfasında "Girişe dön" en üste çıkarır`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/');
    await expect(page).toHaveTitle('Baun Ceng Staj');
    // Hareket paketi sayfayı uzatır; düğme o kurulduktan sonra da en üste götürmeli
    await expect(page.locator('.landing.has-fx')).toBeVisible();
    await page.getByRole('button', { name: 'Girişe dön' }).click();
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
  });
}

test('telefon: menü açılır, sayfa seçilince kapanır', async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await login(page, 'komisyon@balikesir.edu.tr');
  const menu = page.getByRole('button', { name: 'Menü' });
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeHidden();
  await menu.click();
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeVisible();
  await page.locator('header nav').getByRole('link', { name: 'Takvim' }).click();
  await expect(page).toHaveURL(/\/takvim$/);
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeHidden();
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`açılış sayfası: 20 iş günü hesabı (hareket: ${reducedMotion})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateMedia({ reducedMotion });
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.goto('/');
      const start = page.getByLabel('Staja başlama günü');
      await start.scrollIntoViewIfNeeded();
      await start.fill('2027-07-05');
      // 15 Temmuz sayılmadığı için 20. iş günü 2 Ağustos'a kayar
      await expect(page.getByText('2 Ağustos 2027 Pazartesi biter')).toBeVisible();
      await page.getByLabel(/İşyerim Cumartesi/).check();
      await expect(page.getByText('28 Temmuz 2027 Çarşamba biter')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect(page.getByRole('heading', { name: 'Sicil fişi' })).toBeVisible();
      expect(await overflow(page), size.name).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
