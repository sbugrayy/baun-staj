import { parseArgs } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { createSql } from '../db.js';
import { ensureAdmin } from '../lib/admin-account.js';
import { createPasswordLink, PASSWORD_LINK_HOURS } from '../lib/accounts.js';
import { migrate } from '../lib/migrate.js';

/**
 * Tek yönetici hesabını açar ya da yöneticiye yeni parola bağlantısı üretir (parola unutulunca da bu kullanılır).
 *   docker compose exec api node dist/scripts/yonetici.js --eposta ad@ornek.com --ad "Ad Soyad"
 * Bağlantı parola yerine geçer: bu betiği dağıtım (deploy) işine eklemeyin, repo public olduğundan günlükleri herkes görür.
 */
const { values } = parseArgs({ options: { eposta: { type: 'string' }, ad: { type: 'string' } } });
const email = values.eposta === undefined ? undefined : z.string().trim().toLowerCase().email().safeParse(values.eposta);
if (email && !email.success) {
  console.error('--eposta geçerli bir e-posta olmalı');
  process.exit(1);
}

const cfg = loadConfig();
const sql = createSql(cfg.DATABASE_URL);
try {
  await migrate(sql);
  const admin = await ensureAdmin(sql, { email: email?.data, fullName: values.ad?.trim() });
  const link = await createPasswordLink(sql, admin.id);
  console.log(`Yönetici: ${admin.fullName} <${admin.email}>`);
  console.log(`Parola belirleme bağlantısı (tek kullanımlık, ${PASSWORD_LINK_HOURS} saat geçerli, kimseyle paylaşmayın):`);
  console.log(`${cfg.PUBLIC_URL?.replace(/\/+$/, '') ?? 'http://SUNUCU_ADRESI'}${link.path}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await sql.end();
}
