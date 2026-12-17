import { buildApp } from './app.js';
import { loadChecklist } from './checklist/load.js';
import { loadConfig } from './config.js';
import { syncFromWeb } from './calendar/service.js';
import { createSql } from './db.js';
import { migrate } from './lib/migrate.js';
import { createLlmProvider } from './llm/index.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
await migrate(sql);

const llm = createLlmProvider(cfg);
const app = await buildApp({ cfg, sql, llm, checklist: loadChecklist(cfg.CHECKLIST_PATH), now: () => new Date() });

// Akademik takvimi düzenli olarak yeniden çek (ilk çekim açılıştan 1 dk sonra)
let syncTimer: NodeJS.Timeout | undefined;
if (cfg.CALENDAR_SYNC_HOURS > 0) {
  const runSync = async () => {
    try {
      const r = await syncFromWeb({ sql, llm, pageUrl: cfg.CALENDAR_PAGE_URL });
      app.log.info({ calendarSync: r.message }, 'Akademik takvim senkronu');
    } catch (err) {
      app.log.error({ err }, 'Akademik takvim senkronu başarısız');
    }
  };
  setTimeout(runSync, 60_000).unref();
  syncTimer = setInterval(runSync, cfg.CALENDAR_SYNC_HOURS * 3600_000);
  syncTimer.unref();
}

const close = async () => {
  clearInterval(syncTimer);
  await app.close();
  await sql.end();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: cfg.PORT, host: cfg.HOST });
