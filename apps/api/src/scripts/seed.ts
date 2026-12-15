import { loadConfig } from '../config.js';
import { createSql } from '../db.js';
import { migrate } from '../lib/migrate.js';
import { seed } from '../lib/seed-data.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
await migrate(sql);
await seed(sql);
console.log('Örnek veri yüklendi.');
await sql.end();
