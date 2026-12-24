import type { Sql } from '../db.js';
import { logAccount } from './accounts.js';

export interface AdminAccount {
  id: string;
  email: string;
  fullName: string;
}

/**
 * Yönetici varsa onu döndürür, yoksa verilen e-postayla açar. Sistemde tek yönetici olur (users_tek_yonetici);
 * farklı bir e-posta verilirse sessizce başka birini yönetici yapmaz, hata verir.
 */
export async function ensureAdmin(sql: Sql, opts: { email?: string; fullName?: string }): Promise<AdminAccount> {
  const [current] = await sql<AdminAccount[]>`SELECT id, email, full_name AS "fullName" FROM users WHERE is_admin`;
  if (current) {
    if (opts.email && opts.email !== current.email.toLowerCase()) {
      throw new Error(`Yönetici zaten var (${current.email}). Yeni parola bağlantısı için --eposta vermeden çalıştırın.`);
    }
    return current;
  }
  if (!opts.email || !opts.fullName) throw new Error('Henüz yönetici yok: --eposta ve --ad verin');
  const [taken] = await sql`SELECT id FROM users WHERE lower(email) = ${opts.email}`;
  if (taken) throw new Error('Bu e-posta başka bir hesapta kayıtlı; yönetici için ayrı bir e-posta verin');
  const [row] = await sql<AdminAccount[]>`
    INSERT INTO users (email, full_name, role, is_admin) VALUES (${opts.email}, ${opts.fullName}, 'komisyon', true)
    RETURNING id, email, full_name AS "fullName"`;
  await logAccount(sql, row!.id, 'hesap_acildi');
  return row!;
}
