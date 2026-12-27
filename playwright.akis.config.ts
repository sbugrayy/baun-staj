import path from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * Tam akış testi: başvurudan arşive kadar her adımı gerçek sunucu, gerçek PostgreSQL ve tarayıcıyla yürütür. Veri YAZAR;
 * bu yüzden canlıya ya da geliştirme veritabanına değil, her çalıştırmada sıfırlanan kendi veritabanına bağlanır.
 *   E2E_DATABASE_URL (varsayılan postgres://staj:staj@localhost:5432/staj_e2e; ad "_e2e" ile bitmeli)
 * API ve web'i kendisi açar (:3100, :5174). LLM, e-posta, Telegram ve Sheets deneme modundadır; dışarı istek gitmez.
 */
const API_PORT = 3100;
const WEB_PORT = 5174;
/** Sunucunun ürettiği sahte yükleme dosyaları ve depolama klasörü. */
process.env.E2E_DIR ??= path.resolve('test-results-akis');

export default defineConfig({
  // Süren inceleme sayfada 5 saniyede bir yoklanıyor; varsayılan 5 sn yetmez
  expect: { timeout: 15_000 },
  testDir: 'e2e/akis',
  outputDir: 'test-results',
  timeout: 60_000,
  retries: 0,
  // Senaryolar aynı veritabanını ve sunucu saatini paylaşır
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  webServer: [
    {
      command: 'pnpm --filter @baun-staj/api exec tsx test/e2e-server.ts',
      url: `http://localhost:${API_PORT}/api/health`,
      timeout: 90_000,
      env: {
        PORT: String(API_PORT),
        E2E_WEB_URL: `http://localhost:${WEB_PORT}`,
        E2E_DIR: process.env.E2E_DIR,
        E2E_DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://staj:staj@localhost:5432/staj_e2e',
      },
    },
    {
      command: `pnpm --filter @baun-staj/web exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      timeout: 60_000,
      env: { API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
