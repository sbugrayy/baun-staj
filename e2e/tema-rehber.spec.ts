import { expect, type Page, test } from '@playwright/test';

/**
 * Koyu tema hiçbir sayfada açık renkli kalmamalı ve yazı okunmalı; site rehberi her rolde her adımın yerini bulmalı;
 * telefonda açılış sayfasındaki takvim, altındaki yazının üstüne binmemeli. Veri yazmaz.
 */

const PHONE = { width: 390, height: 740 };
const DESKTOP = { width: 1280, height: 800 };

const COMMON = ['/evrak', '/bildirimler', '/hesap'];
const ROLES: Record<string, string[]> = {
  'can.ozturk@ogr.balikesir.edu.tr': ['/basvurular', '/basvurular/yeni', ...COMMON],
  'komisyon@balikesir.edu.tr': [
    '/basvurular',
    '/takvim',
    '/defterler',
    '/arsiv',
    '/gonderimler',
    '/ornek-belgeler',
    '/asistan/bilgi-tabani',
    ...COMMON,
  ],
  'danisman@balikesir.edu.tr': ['/basvurular', '/defterler', '/arsiv', ...COMMON],
  'stajburosu@balikesir.edu.tr': ['/basvurular', '/arsiv', '/gonderimler', ...COMMON],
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

/** Zeminiyle karşıtlığı 4,5'in (büyük yazıda 3'ün) altında kalan yazılar ve açık renkli kalmış geniş alanlar. */
const problems = (page: Page) =>
  page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
      willReadFrequently: true,
    })!;
    const parse = (c: string): Rgba => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (t: Rgba, u: Rgba): Rgba => [0, 1, 2].map((i) => t[i]! * t[3] + u[i]! * (1 - t[3])).concat(1) as Rgba;
    const lum = (c: Rgba) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ground = (e: Element | null): Rgba => {
      if (!e) return parse('Canvas');
      const c = parse(getComputedStyle(e).backgroundColor);
      return c[3] === 1 ? c : over(c, ground(e.parentElement));
    };
    const found: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('body *')) {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      if (r.width < 2 || r.height < 2 || s.visibility === 'hidden' || e.closest('svg, [disabled], canvas')) continue;
      const name = `${e.tagName.toLowerCase()}.${e.className}`;
      const own = parse(s.backgroundColor);
      if (own[3] > 0.5 && lum(own) > 0.5 && r.width * r.height > 30_000 && !e.matches('.tour-invite')) found.push(`açık zemin: ${name}`);
      const field = e.matches('input:not([type=checkbox], [type=radio], [type=file]), select, textarea');
      if (!field && ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      const bg = ground(e);
      const [a, b] = [lum(over(parse(s.color), bg)), lum(bg)].sort((x, y) => y - x) as [number, number];
      const ratio = (a + 0.05) / (b + 0.05);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.6 && Number(s.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) found.push(`${ratio.toFixed(1)}: ${name} "${(e.textContent ?? '').trim().slice(0, 30)}"`);
    }
    return [...new Set(found)];
  });

/** Her parçası dolu örnek sohbet (AI cevabı deneme modunda gelmez). */
const SOHBET = [
  { id: 's', role: 'user', content: '6 Temmuz 2027 başlarsam ne zaman biter?', meta: {}, feedback: null, createdAt: '2026-12-27T09:00:00Z' },
  {
    id: 'c',
    role: 'assistant',
    content: 'Stajınız **3 Ağustos 2027** günü biter [1].\n\n- 15 Temmuz sayılmaz.',
    meta: {
      mode: 'llm',
      model: 'örnek-model',
      unverifiedDates: [],
      hesaplar: [{ tur: 'bitis', baslik: '20 iş günü stajın bitişi', satirlar: ['Başlangıç: 6 Temmuz 2027 Salı'], uyarilar: ['Staj Pazartesi başlamalıdır.'] }],
      sources: [{ n: 1, title: 'Bölüm kuralları', heading: 'Staj süresi', url: 'https://example.com', kind: 'dosya', excerpt: 'Bir staj tam 20 iş günüdür.' }],
    },
    feedback: 1,
    createdAt: '2026-12-27T09:01:00Z',
  },
];

for (const colorScheme of ['dark', 'light'] as const) {
  for (const [email, pages] of Object.entries(ROLES)) {
    test(`${colorScheme === 'dark' ? 'koyu' : 'açık'} tema: ${email.split('@')[0]} sayfaları okunur`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.setViewportSize(DESKTOP);
      await login(page, email);
      const check = async (where: string) => {
        await page.waitForLoadState('networkidle');
        const list = await problems(page);
        expect.soft(colorScheme === 'dark' ? list : list.filter((p) => !p.startsWith('açık zemin')), where).toEqual([]);
      };
      for (const p of pages) {
        await page.goto(p);
        await expect(page.locator('main h1').first(), p).toBeVisible();
        await check(p);
      }
      await page.goto('/basvurular');
      const select = page.locator('.page-head select');
      if (await select.count()) await select.selectOption({ label: 'Tümü' });
      await page.waitForLoadState('networkidle');
      const links = await page.locator('table a[href^="/basvurular/"]').evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute('href')!))]);
      for (const href of links.slice(0, 8)) {
        await page.goto(href);
        await expect(page.getByRole('heading', { name: 'Başvuru bilgileri' })).toBeVisible();
        await check(href);
      }
      await page.setViewportSize(PHONE);
      await page.goto('/evrak');
      await page.getByRole('button', { name: 'Menü' }).click();
      await check('telefon menüsü');
      await page.goto('/evrak');
      await page.getByRole('button', { name: 'Staj asistanını aç' }).click();
      await check('asistan');
      await page.route('**/api/assistant/messages', (r) => r.fulfill({ json: SOHBET }));
      await page.reload();
      await page.locator('.hesaplar summary').click();
      await page.locator('.source').first().click();
      await page.getByRole('button', { name: 'Sohbeti temizle' }).click();
      await expect(page.getByText('Bu sohbet silinsin mi?')).toBeVisible();
      await check('asistan cevabı');
    });
  }
}

test('koyu tema: açılış sayfası okunur, seçim kalıcıdır ve cihaza göre seçeneği geri döner', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Koyu tema' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // Takvimin kâğıt kutuları ve sahte belgeler bilerek açık renktir
  expect((await problems(page)).filter((p) => p.startsWith('açık zemin'))).toEqual([]);

  await login(page, 'can.ozturk@ogr.balikesir.edu.tr');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.goto('/hesap');
  await page.getByLabel('Cihaza göre').check();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
});

for (const size of [DESKTOP, PHONE]) {
  for (const email of Object.keys(ROLES)) {
    test(`rehber: ${email.split('@')[0]} ${size === PHONE ? 'telefonda' : 'bilgisayarda'} bütün adımları gezer`, async ({ page }) => {
      await page.setViewportSize(size);
      await login(page, email);
      await page.goto('/evrak');
      await page.getByRole('button', { name: 'Rehberi başlat' }).click();
      const card = page.getByRole('dialog');
      let steps = 0;
      for (; ; steps++) {
        await expect(card).toBeVisible();
        const title = await card.getByRole('heading').innerText();
        await expect(card, `"${title}" adımının yeri bulunamadı`).toHaveAttribute('data-found', 'true');
        await page.waitForTimeout(350); // vurgu yerine otursun
        const at = await page.evaluate(() => {
          const c = document.querySelector('.tour-card')!.getBoundingClientRect();
          const l = document.querySelector('.tour-light')!.getBoundingClientRect();
          const covered = Math.max(0, Math.min(c.right, l.right) - Math.max(c.left, l.left)) * Math.max(0, Math.min(c.bottom, l.bottom) - Math.max(c.top, l.top));
          return {
            card: c.top >= 0 && c.left >= 0 && c.right <= innerWidth && c.bottom <= innerHeight,
            light: l.top < innerHeight && l.bottom > 0 && l.width > 20 && l.height > 20,
            covered: covered / (l.width * l.height),
          };
        });
        expect(at.card && at.light, `"${title}" ekrana sığmıyor`).toBe(true);
        expect(at.covered, `"${title}" kartı anlattığı yeri örtüyor`).toBeLessThan(0.35);
        const last = card.getByRole('button', { name: 'Bitir' });
        if (await last.isVisible()) {
          await last.click();
          break;
        }
        await card.getByRole('button', { name: 'İleri' }).click();
        await expect(card.getByText(`${steps + 2} / `)).toBeAttached();
      }
      expect(steps).toBeGreaterThan(5);
      await expect(card).toBeHidden();
      await expect(page).toHaveURL(/\/evrak$/);
      // Davet bir kez cevaplanınca kalkar; rehber Hesabım sayfasından yeniden açılır ve Esc ile kapanır
      await page.reload();
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Rehberi başlat' })).toBeHidden();
      await page.goto('/hesap');
      await page.getByRole('button', { name: 'Site rehberini başlat' }).click();
      await expect(card).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(card).toBeHidden();
    });
  }
}

test('telefon: açılıştaki takvim altındaki yazının üstüne binmez', async ({ page }) => {
  for (const size of [
    { width: 360, height: 560 },
    { width: 412, height: 750 },
    { width: 390, height: 844 },
    { width: 820, height: 1100 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    if (!(await page.locator('.has-3d').count())) test.skip(true, 'WebGL yok: takvim düz çizilir');
    // Açılır açılmaz hızlı kaydırma
    for (const by of [0, -0.4, 0.3]) {
      const gap = await page.evaluate(async (by) => {
        const calc = document.querySelector('.calc')!;
        window.scrollTo({ top: calc.getBoundingClientRect().top + window.scrollY + by * innerHeight, behavior: 'instant' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return document.querySelector('.calc-panel')!.getBoundingClientRect().top - document.querySelector('.calc-flat')!.getBoundingClientRect().bottom;
      }, by);
      expect(gap, `${size.width}x${size.height}`).toBeGreaterThanOrEqual(0);
      const hit = await page.evaluate(() => {
        // Başlığın olduğu noktada en üstte başlık olmalı, tuval değil
        const r = document.querySelector('.calc-panel h2')!.getBoundingClientRect();
        if (r.top < 0 || r.bottom > innerHeight) return true;
        return !!document.elementFromPoint(r.left + 5, r.top + r.height / 2)?.closest('.calc-panel');
      });
      expect(hit, `${size.width}x${size.height}`).toBe(true);
    }
  }
});
