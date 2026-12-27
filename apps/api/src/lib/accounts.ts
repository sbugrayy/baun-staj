import type { Sql } from '../db.js';
import { HttpError } from './http.js';
import { newToken, tokenHash } from './password.js';

export const PASSWORD_LINK_HOURS = 72;
/** "Parolamı unuttum" bağlantısı: isteyen kişi e-postasının başındadır, kısa tutulur. */
export const RESET_LINK_HOURS = 1;
export const REGISTRATION_HOURS = 24;

export type AccountEvent =
  | 'giris'
  | 'giris_basarisiz'
  | 'parola_belirlendi'
  | 'parola_degistirildi'
  | 'hesap_acildi'
  | 'hesap_duzenlendi'
  | 'hesap_kapatildi'
  | 'hesap_yeniden_acildi'
  | 'baglanti_uretildi'
  | 'kayit_oldu'
  | 'davet_gonderildi'
  | 'parola_yenileme_istendi'
  | 'eposta_gonderilemedi';

export async function logAccount(sql: Sql, userId: string, type: AccountEvent, opts: { actorId?: string; ip?: string } = {}): Promise<void> {
  await sql`
    INSERT INTO account_events (user_id, actor_id, type, ip)
    VALUES (${userId}, ${opts.actorId ?? userId}, ${type}, ${opts.ip ?? null})`;
}

/**
 * Tek kullanımlık parola belirleme bağlantısının yolu. Anahtar # sonrasında durur: tarayıcı onu sunucuya
 * göndermez, günlüklere ve Referer başlığına düşmez. Önceki bağlantı geçersizleşir.
 */
export async function createPasswordLink(sql: Sql, userId: string, hours = PASSWORD_LINK_HOURS): Promise<{ path: string; expiresAt: Date }> {
  const token = newToken();
  const [row] = await sql<{ expiresAt: Date }[]>`
    INSERT INTO password_links (user_id, token_hash, expires_at)
    VALUES (${userId}, ${tokenHash(token)}, now() + ${hours} * interval '1 hour')
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()
    RETURNING expires_at AS "expiresAt"`;
  return { path: `/parola#${token}`, expiresAt: row!.expiresAt };
}

/** Adres için tek kullanımlık kayıt bağlantısı; `studentNo` yalnız adresten belliyse doludur. Öncekiler de geçerli kalır: adresi bilen biri öğrencinin bağlantısını bozamasın. */
export async function createRegistration(sql: Sql, email: string, studentNo: string | null): Promise<{ path: string }> {
  const token = newToken();
  await sql`DELETE FROM registrations WHERE expires_at <= now()`;
  await sql`
    INSERT INTO registrations (token_hash, email, student_no, expires_at)
    VALUES (${tokenHash(token)}, ${email}, ${studentNo}, now() + ${REGISTRATION_HOURS} * interval '1 hour')`;
  return { path: `/kayit#${token}` };
}

/** Eşsizlik hatasını (e-posta / öğrenci no) anlaşılır 409'a çevirir. */
export async function uniqueAccount<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const e = err as { code?: string; constraint_name?: string };
    if (e.code === '23505') {
      throw new HttpError(409, e.constraint_name?.includes('student_no') ? 'Bu öğrenci numarası başka bir hesapta kayıtlı' : 'Bu e-posta başka bir hesapta kayıtlı');
    }
    throw err;
  }
}
