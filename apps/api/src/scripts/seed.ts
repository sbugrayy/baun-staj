import { loadConfig } from '../config.js';
import { createSql } from '../db.js';
import { seedDemoApplications } from '../lib/demo-applications.js';
import { seedDemoClosings } from '../lib/demo-closings.js';
import { createLlmProvider } from '../llm/index.js';
import { migrate } from '../lib/migrate.js';
import { seed } from '../lib/seed-data.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
await migrate(sql);
await seed(sql);
const demos = await seedDemoApplications(sql, cfg.STORAGE_DIR);
const closings = await seedDemoClosings(sql, cfg.STORAGE_DIR, createLlmProvider(cfg));
console.log(`Örnek veri yüklendi (${demos} yeni onaylı örnek başvuru, ${closings} bitmiş staj + defter).`);
await sql.end();
