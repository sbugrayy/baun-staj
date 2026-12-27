import { defineConfig } from '@playwright/test';

/**
 * Uçtan uca duman testi. Hedef BASE_URL (varsayılan yerel `pnpm dev`: http://localhost:5173).
 * Canlıya karşı: BASE_URL=https://staj.bugrayildirim.tr pnpm e2e
 * Testler veri yazmaz (yalnız mock girişle sayfaları gezer, asistana bir soru sorar).
 * Chromium başka yerdeyse: PW_CHROMIUM_PATH=/yol/chromium pnpm e2e
 */
export default defineConfig({
  testDir: 'e2e',
  // Veri yazan tam akış ayrı çalışır: playwright.akis.config.ts (pnpm e2e:akis)
  testIgnore: 'akis/**',
  timeout: 120_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:5173',
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
});
