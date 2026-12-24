import type { Sql } from '../db.js';
import { newToken, tokenHash } from './password.js';

export const PASSWORD_LINK_HOURS = 72;

export type AccountEvent =
  | 'giris'
  | 'giris_basarisiz'
  | 'parola_belirlendi'
  | 'parola_degistirildi'
  | 'hesap_acildi'
  | 'hesap_duzenlendi'
  | 'hesap_kapatildi'
  | 'hesap_yeniden_acildi'
  | 'baglanti_uretildi';

export async function logAccount(sql: Sql, userId: string, type: AccountEvent, opts: { actorId?: string; ip?: string } = {}): Promise<void> {
  await sql`
    INSERT INTO account_events (user_id, actor_id, type, ip)
    VALUES (${userId}, ${opts.actorId ?? userId}, ${type}, ${opts.ip ?? null})`;
}

/**
 * Tek kullanımlık parola belirleme bağlantısının yolu. Anahtar # sonrasında durur: tarayıcı onu sunucuya
 * göndermez, günlüklere ve Referer başlığına düşmez. Önceki bağlantı geçersizleşir.
 */
export async function createPasswordLink(sql: Sql, userId: string): Promise<{ path: string; expiresAt: Date }> {
  const token = newToken();
  const [row] = await sql<{ expiresAt: Date }[]>`
    INSERT INTO password_links (user_id, token_hash, expires_at)
    VALUES (${userId}, ${tokenHash(token)}, now() + ${PASSWORD_LINK_HOURS} * interval '1 hour')
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()
    RETURNING expires_at AS "expiresAt"`;
  return { path: `/parola#${token}`, expiresAt: row!.expiresAt };
}
