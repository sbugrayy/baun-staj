import { buildApp } from './app.js';
import { loadChecklist } from './checklist/load.js';
import { loadConfig } from './config.js';
import { recompute } from './calendar/service.js';
import { createSql } from './db.js';
import { recoverDispatches } from './mail/bureau.js';
import { migrate } from './lib/migrate.js';
import { createLlmProvider } from './llm/index.js';
import { createTelegramClient } from './telegram/client.js';
import { TelegramWorker } from './telegram/worker.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
await migrate(sql);

const llm = createLlmProvider(cfg);
const telegram = createTelegramClient(cfg);
const app = await buildApp({ cfg, sql, llm, telegram, checklist: loadChecklist(cfg.CHECKLIST_PATH), now: () => new Date() });
const telegramWorker = new TelegramWorker(sql, telegram, { publicUrl: cfg.PUBLIC_URL, polling: cfg.TELEGRAM_POLLING, log: app.log });

// Göçle gelen veriler ve geçmiş yıl onayları için pencereleri açılışta yeniden hesapla
await recompute(sql);
await recoverDispatches(sql);

const close = async () => {
  // Önce yarım arka plan işlerini bırak: Docker 10 sn sonra süreci zorla kapatır
  await Promise.all([app.checks.stop(), app.reviews.stop()]);
  await telegramWorker.stop();
  await app.close();
  await sql.end();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: cfg.PORT, host: cfg.HOST });
telegramWorker.start();
// Yarım kalan ön kontrol ve defter/sicil inceleme işlerini al (sunucu iş sürerken yeniden başlamış olabilir) ve kuyruğu yokla
app.checks.start();
app.reviews.start();

// Sohbet asistanının bilgi tabanını arka planda eşitle (gömme uzun sürebilir; açılışı bekletmez)
app.assistant
  .reindex()
  .then((s) => app.log.info({ assistantIndex: s }, 'Asistan bilgi tabanı hazır'))
  .catch((err) => app.log.error(err, 'Asistan bilgi tabanı eşitlenemedi'));
