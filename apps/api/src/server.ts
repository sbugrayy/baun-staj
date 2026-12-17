import { buildApp } from './app.js';
import { loadChecklist } from './checklist/load.js';
import { loadConfig } from './config.js';
import { recompute } from './calendar/service.js';
import { createSql } from './db.js';
import { migrate } from './lib/migrate.js';
import { createLlmProvider } from './llm/index.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
await migrate(sql);

const llm = createLlmProvider(cfg);
const app = await buildApp({ cfg, sql, llm, checklist: loadChecklist(cfg.CHECKLIST_PATH), now: () => new Date() });

// Göçle gelen veriler ve geçmiş yıl onayları için pencereleri açılışta yeniden hesapla
await recompute(sql);

const close = async () => {
  await app.close();
  await sql.end();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: cfg.PORT, host: cfg.HOST });
