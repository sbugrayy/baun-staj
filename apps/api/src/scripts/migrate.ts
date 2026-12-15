import { loadConfig } from '../config.js';
import { createSql } from '../db.js';
import { migrate } from '../lib/migrate.js';

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
const applied = await migrate(sql);
console.log(applied.length ? `Uygulanan göçler: ${applied.join(', ')}` : 'Şema güncel.');
await sql.end();
