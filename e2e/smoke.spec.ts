import { expect, type Page, test } from '@playwright/test';

/**
 * Her rol için giriş yapıp rolün gördüğü sayfaları gezer: 5xx yanıt, konsol hatası ya da
 * "Sayfa bulunamadı" çıkmamalı; rolün göremeyeceği sayfa da açılmamalı. Veri değiştirmez.
 * Ayrıntılı (veri yazan) akış için: docs/calisma-akisi.md → Uçtan uca test.
 */

interface Role {
  /** Örnek hesap (seed). Yerelde (AUTH_MODE=mock) parolasız girilir. */
  login: string;
  pages: string[];
  hidden: string[];
}

const ROLES: Record<string, Role> = {
  ogrenci: {
    login: 'zeynep.demir@ogr.balikesir.edu.tr',
    pages: ['/basvurular', '/basvurular/yeni', '/evrak', '/bildirimler'],
    hidden: ['/takvim', '/defterler', '/arsiv', '/gonderimler', '/asistan/bilgi-tabani'],
  },
  komisyon: {
    login: 'komisyon@balikesir.edu.tr',
    pages: ['/basvurular', '/takvim', '/defterler', '/arsiv', '/gonderimler', '/evrak', '/asistan/bilgi-tabani', '/bildirimler'],
    hidden: [],
  },
  danisman: {
    login: 'danisman@balikesir.edu.tr',
    pages: ['/basvurular', '/defterler', '/arsiv', '/evrak', '/bildirimler'],
    hidden: ['/takvim', '/gonderimler', '/asistan/bilgi-tabani'],
  },
  staj_burosu: {
    login: 'stajburosu@balikesir.edu.tr',
    pages: ['/basvurular', '/arsiv', '/gonderimler', '/evrak', '/bildirimler'],
    hidden: ['/takvim', '/defterler', '/asistan/bilgi-tabani'],
  },
};

function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`konsol: ${m.text()} ${m.location().url}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return problems;
}

/** Canlıda parolalı giriş var: yönetici panelinden örnek hesaplara aynı parola verilip E2E_PAROLA ile geçirilir. */
async function loginAs(page: Page, email: string) {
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
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeVisible();
}

for (const [role, r] of Object.entries(ROLES)) {
  test(`${role}: sayfalar hatasız açılır`, async ({ page }) => {
    const problems = watch(page);
    await loginAs(page, r.login);
    for (const p of r.pages) {
      await page.goto(p);
      await expect(page.locator('main h1').first(), p).toBeVisible();
      await expect(page.locator('main'), p).not.toContainText('Sayfa bulunamadı');
      await expect(page.locator('main'), p).not.toContainText('Beklenmeyen bir hata');
    }
    // Asistan ayrı sayfa değil, her sayfada sağ alttaki balon
    await expect(page.getByRole('button', { name: 'Staj asistanını aç' })).toBeVisible();
    for (const p of r.hidden) {
      await page.goto(p);
      await expect(page.locator('main'), `${p} bu role kapalı olmalı`).toContainText('Sayfa bulunamadı');
    }
    expect(problems).toEqual([]);
  });
}

test('komisyon: onaylı başvuruların belgeleri indirilebilir', async ({ page }) => {
  await loginAs(page, ROLES.komisyon!.login);
  const pending = await page.evaluate(async () => (await fetch('/api/bureau/pending')).json());
  const failed: string[] = [];
  for (const a of pending.applications as { id: string; fullName: string; internshipType: string; hasEk1: boolean; hasEk3: boolean }[]) {
    const kinds = [a.hasEk1 ? (a.internshipType === 'yaz' ? 'ek1' : 'ek1a') : null, a.hasEk3 ? 'ek3' : null].filter(Boolean);
    for (const k of kinds) {
      const status = await page.evaluate(async (u) => (await fetch(u)).status, `/api/applications/${a.id}/documents/${k}`);
      if (status !== 200) failed.push(`${a.fullName} ${k}: ${status}`);
    }
  }
  expect(failed, 'staj bürosuna gidecek belgelerin dosyası sunucuda olmalı').toEqual([]);
});

test('öğrenci: asistan defter son teslimini hesap kartıyla cevaplar', async ({ page }) => {
  await loginAs(page, ROLES.ogrenci!.login);
  const res = await page.evaluate(async () => {
    const r = await fetch('/api/assistant/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Staj defterimi en geç ne zaman teslim etmeliyim?' }),
    });
    return { status: r.status, body: await r.json() };
  });
  // Saatlik soru sınırına takılırsa testi geç (canlıda paylaşılan kullanıcı)
  test.skip(res.status === 429, 'asistan saatlik soru sınırı doldu');
  expect(res.status).toBe(200);
  const hesaplar = (res.body.meta?.hesaplar ?? []) as { tur: string; satirlar: string[] }[];
  expect(hesaplar.find((h) => h.tur === 'defter')?.satirlar.join(' ')).toMatch(/staj bitişinden sonraki ilk/);
});

test('öğrenci: asistan balonu her sayfada açılır ve sayfa değişince sohbet kalır', async ({ page }) => {
  const problems = watch(page);
  await loginAs(page, ROLES.ogrenci!.login);
  await page.goto('/basvurular');

  const dialog = page.getByRole('dialog', { name: 'Staj asistanı' });
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Staj asistanını aç' }).click();
  await expect(dialog).toBeVisible();

  const textarea = dialog.locator('textarea');
  const draft = 'Taslak soru metni';
  await textarea.fill(draft);

  await page.locator('header nav').getByRole('link', { name: 'Evrak' }).click();
  await expect(page).toHaveURL(/\/evrak$/);
  await expect(dialog).toBeVisible();
  await expect(textarea).toHaveValue(draft);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.goto('/asistan');
  await expect(page).toHaveURL(/\/basvurular$/);
  await expect(dialog).toBeVisible();

  expect(problems).toEqual([]);
});
