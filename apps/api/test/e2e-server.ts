import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { computeEndDate, DEFAULT_HOLIDAYS, listWorkdays } from '@baun-staj/shared';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { recompute } from '../src/calendar/service.js';
import { loadChecklist } from '../src/checklist/load.js';
import { loadConfig } from '../src/config.js';
import { createSql } from '../src/db.js';
import { createPasswordLink } from '../src/lib/accounts.js';
import { ensureAdmin } from '../src/lib/admin-account.js';
import { CLOSING_DEMOS } from '../src/lib/demo-closings.js';
import { migrate } from '../src/lib/migrate.js';
import { ek1Pdf, evaluationPdf, logbookPdf, scanPdf } from '../src/lib/sample-docs.js';
import { seed } from '../src/lib/seed-data.js';
import { MockProvider } from '../src/llm/mock.js';
import { rowFromForm, studentEk3Template } from '../src/mail/ek3.js';
import { createTelegramClient } from '../src/telegram/client.js';
import { TelegramWorker } from '../src/telegram/worker.js';

/**
 * Tam akış testinin (pnpm e2e:akis) sunucusu: server.ts ile aynı uygulama, farkı boş veritabanıyla başlaması, dış
 * hizmetlerin deneme modunda olması ve saatin POST /api/__e2e/clock ile ileri alınabilmesidir (başvuru → staj → defter).
 * Yalnız testte çalışır, derlemeye girmez.
 */
const url = process.env.E2E_DATABASE_URL ?? '';
const dir = process.env.E2E_DIR ?? '';
// Şemayı siler: yanlışlıkla gerçek veritabanına bağlanmasın
if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('E2E_DATABASE_URL "_e2e" ile biten bir veritabanı olmalı');
if (!path.isAbsolute(dir)) throw new Error('E2E_DIR mutlak yol olmalı');

const storage = path.join(dir, 'storage');
const files = path.join(dir, 'belgeler');
await rm(storage, { recursive: true, force: true });
await mkdir(files, { recursive: true });

// Ortamdaki gerçek anahtarlar (LLM, SMTP, Telegram, Google) bilerek okunmaz
const cfg = loadConfig({ NODE_ENV: 'development', AUTH_MODE: 'mock', PORT: process.env.PORT, DATABASE_URL: url, STORAGE_DIR: storage, STAJ_BUROSU_EMAIL: 'buro@ornek.invalid', PUBLIC_URL: process.env.E2E_WEB_URL, STUDENT_DAILY_CHECKS: '100' });
const sql = createSql(url);
await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await migrate(sql);
await seed(sql);
await recompute(sql);
// Yönetici akışı (04-yonetici) bağlantıyı bu dosyadan okur; gerçekte dist/scripts/yonetici.js yazdırır
const admin = await ensureAdmin(sql, { email: 'yonetici@ornek.invalid', fullName: 'Deneme Yöneticisi' });
await writeFile(path.join(files, 'yonetici-baglantisi.txt'), (await createPasswordLink(sql, admin.id)).path);

// --- Sahte yükleme dosyaları: Ayşe Yılmaz, 12.07.2027'de başlayan yaz stajı ---
const demo = CLOSING_DEMOS[0]!;
const startDate = '2027-07-12';
const endDate = computeEndDate(startDate, 20, { saturday: false, holidays: DEFAULT_HOLIDAYS });
const form = {
  ...demo.form,
  fullName: 'Ayşe Yılmaz',
  studentNo: '202113709001',
  nationalId: '10000000146',
  email: 'ayse.yilmaz@ogr.balikesir.edu.tr',
  startDate,
  endDate,
};
const days = listWorkdays(startDate, endDate, { saturday: false, holidays: DEFAULT_HOLIDAYS });
const entries = demo.entries(days, []);
const logbook = { form, supervisor: demo.supervisor, advisor: demo.advisor, company: demo.company };
const ek1 = await ek1Pdf({ kind: 'ek1', form, company: demo.company, employer: demo.employer }, { handwritten: true });
const scanned = await scanPdf(ek1);
if (!scanned) throw new Error('pdftoppm gerekli (poppler-utils)');
const out: Record<string, Buffer> = {
  'ek1.pdf': scanned,
  'ek1-dijital.pdf': ek1,
  'ek3.xlsx': await studentEk3Template(rowFromForm(form, 'Bilgisayar Mühendisliği')),
  'defter.pdf': await logbookPdf({ ...logbook, entries }),
  'defter-eksik.pdf': await logbookPdf({ ...logbook, entries: entries.slice(0, 15) }),
  'sicil.pdf': await evaluationPdf({
    form,
    supervisor: demo.supervisor,
    supervisorTitle: demo.supervisorTitle,
    grades: ['A', 'A', 'B', 'A', 'A'],
    attendedDays: 20,
    absentDays: 0,
    result: 'olumlu',
    stamped: true,
    topic: demo.topic,
    sections: demo.sections,
    company: demo.company,
  }),
};
for (const [name, buf] of Object.entries(out)) await writeFile(path.join(files, name), buf);

let clock = new Date('2027-06-07T09:00:00Z');
const telegram = createTelegramClient(cfg);
const app = await buildApp({ cfg, sql, llm: new MockProvider(), telegram, checklist: loadChecklist(), now: () => clock });
app.post('/api/__e2e/clock', async (req) => {
  clock = new Date(z.object({ now: z.string().datetime() }).parse(req.body).now);
  return { now: clock };
});
const worker = new TelegramWorker(sql, telegram, { polling: false, log: app.log });

const close = async () => {
  await worker.stop();
  await app.close();
  await sql.end();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.assistant.reindex();
await app.listen({ port: cfg.PORT, host: '127.0.0.1' });
worker.start();
app.checks.start();
app.reviews.start();
