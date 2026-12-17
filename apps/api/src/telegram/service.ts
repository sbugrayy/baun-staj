import { randomInt } from 'node:crypto';
import { STATUS_LABELS, type ApplicationStatus } from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { TelegramApiError, type TelegramClient, type TelegramUpdate } from './client.js';

/** Bağlama kodunun geçerlilik süresi. */
export const LINK_CODE_TTL_MIN = 15;
/** Bir bildirim için en fazla deneme; sonra telegram_status = 'hata'. */
export const MAX_ATTEMPTS = 5;

// Karışmaya açık harfler (0/O, 1/I) çıkarıldı.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function newCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

export async function createLinkCode(sql: Sql, userId: string, now: Date): Promise<{ code: string; expiresAt: Date }> {
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MIN * 60_000);
  // Önceki kullanılmamış kodlar geçersizleşir; ekranda yalnız son kod geçerlidir.
  await sql`DELETE FROM telegram_link_codes WHERE user_id = ${userId} AND used_at IS NULL`;
  for (;;) {
    const code = newCode();
    const rows = await sql`
      INSERT INTO telegram_link_codes (code, user_id, expires_at) VALUES (${code}, ${userId}, ${expiresAt})
      ON CONFLICT (code) DO NOTHING RETURNING code`;
    if (rows.length) return { code, expiresAt };
  }
}

export type LinkResult =
  | { ok: true; userId: string; fullName: string }
  | { ok: false; reason: 'gecersiz' | 'suresi_doldu' };

/** "/start KOD" ile gelen sohbeti koda ait kullanıcıya bağlar. Aynı sohbet başka kullanıcıdaysa oradan alınır. */
export async function linkByCode(sql: Sql, rawCode: string, chatId: string, username: string | null, now: Date): Promise<LinkResult> {
  const code = rawCode.trim().toUpperCase();
  return sql.begin(async (tx) => {
    const [row] = await tx<{ userId: string; expiresAt: Date; usedAt: Date | null; fullName: string }[]>`
      SELECT c.user_id AS "userId", c.expires_at AS "expiresAt", c.used_at AS "usedAt", u.full_name AS "fullName"
      FROM telegram_link_codes c JOIN users u ON u.id = c.user_id WHERE c.code = ${code} FOR UPDATE OF c`;
    if (!row || row.usedAt) return { ok: false, reason: 'gecersiz' } as const;
    if (row.expiresAt.getTime() < now.getTime()) return { ok: false, reason: 'suresi_doldu' } as const;
    await tx`UPDATE telegram_link_codes SET used_at = ${now} WHERE code = ${code}`;
    await tx`
      UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL, telegram_linked_at = NULL
      WHERE telegram_chat_id = ${chatId} AND id <> ${row.userId}`;
    await tx`
      UPDATE users SET telegram_chat_id = ${chatId}, telegram_username = ${username}, telegram_linked_at = ${now}
      WHERE id = ${row.userId}`;
    return { ok: true, userId: row.userId, fullName: row.fullName } as const;
  });
}

export async function unlink(sql: Sql, where: { userId: string } | { chatId: string }): Promise<boolean> {
  const rows =
    'userId' in where
      ? await sql`UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL, telegram_linked_at = NULL
                  WHERE id = ${where.userId} AND telegram_chat_id IS NOT NULL RETURNING id`
      : await sql`UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL, telegram_linked_at = NULL
                  WHERE telegram_chat_id = ${where.chatId} RETURNING id`;
  if (rows.length) {
    // Bağlantı kesilince kuyrukta bekleyenler artık iletilmez.
    await sql`UPDATE notifications SET telegram_status = 'yok', telegram_next_at = NULL
              WHERE user_id = ANY(${rows.map((r) => r.id as string)}) AND telegram_status = 'bekliyor'`;
  }
  return rows.length > 0;
}

const HELP = [
  '<b>BAÜ Bilgisayar Müh. Staj Sistemi</b>',
  '',
  'Bu bot staj başvurunuzdaki gelişmeleri (ön kontrol sonucu, komisyon kararı, staj bürosuna iletim) size bildirir.',
  '',
  'Bağlamak için sistemde <i>Bildirimler → Telegram\'ı bağla</i> deyin; çıkan bağlantıya dokunun ya da kodu buraya <code>/start KOD</code> diye yazın.',
  '',
  '/durum — başvurularınızın son durumu',
  '/ayril — bildirimleri durdur (hesap bağlantısını kaldır)',
].join('\n');

/** Bottan gelen tek bir mesajı işler ve yanıtı gönderir. */
export async function handleUpdate(sql: Sql, client: TelegramClient, update: TelegramUpdate, now: Date): Promise<void> {
  const msg = update.message;
  if (!msg?.text || msg.chat.type !== 'private') return;
  const chatId = String(msg.chat.id);
  const username = msg.from?.username ?? msg.chat.username ?? null;
  const [cmd = '', ...args] = msg.text.trim().split(/\s+/);
  const command = cmd.toLowerCase().replace(/@\w+$/, '');
  const reply = (html: string) => client.sendMessage(chatId, html);

  if (command === '/start' || command === '/kod' || /^[A-Z2-9]{8}$/i.test(cmd)) {
    const code = command === '/start' || command === '/kod' ? args[0] : cmd;
    if (!code) return reply(HELP);
    const r = await linkByCode(sql, code, chatId, username, now);
    if (r.ok) {
      return reply(
        `✅ Hesabınız bağlandı: <b>${escapeHtml(r.fullName)}</b>.\nBaşvurunuzla ilgili bildirimler artık buraya da gelecek.\n\n/durum yazarak son durumu görebilirsiniz.`,
      );
    }
    return reply(
      r.reason === 'suresi_doldu'
        ? '⌛ Kodun süresi dolmuş. Sistemde <i>Telegram\'ı bağla</i> diyerek yeni kod alın.'
        : '❌ Kod geçersiz ya da daha önce kullanılmış. Sistemde <i>Telegram\'ı bağla</i> diyerek yeni kod alın.',
    );
  }

  const [user] = await sql<{ id: string; fullName: string; role: string }[]>`
    SELECT id, full_name AS "fullName", role FROM users WHERE telegram_chat_id = ${chatId}`;

  if (command === '/ayril' || command === '/stop') {
    if (!user) return reply('Bu sohbet bir hesaba bağlı değil.');
    await unlink(sql, { chatId });
    return reply('Bağlantı kaldırıldı; artık Telegram bildirimi almayacaksınız. Sistem içi bildirimler sürer.');
  }

  if (command === '/durum') {
    if (!user) return reply('Bu sohbet bir hesaba bağlı değil.\n\n' + HELP);
    if (user.role === 'ogrenci') {
      const apps = await sql<{ status: ApplicationStatus; company: string | null; no: string | null; start: string }[]>`
        SELECT status, form->>'companyName' AS company, form->>'internshipNo' AS no, start_date::text AS start
        FROM applications WHERE student_id = ${user.id} ORDER BY created_at DESC LIMIT 5`;
      if (!apps.length) return reply('Henüz başvurunuz yok.');
      const lines = apps.map(
        (a) => `• Staj ${escapeHtml(a.no ?? '?')} — ${escapeHtml(a.company ?? 'firma yok')} (${a.start}): <b>${STATUS_LABELS[a.status]}</b>`,
      );
      return reply(`<b>Başvurularınız</b>\n${lines.join('\n')}`);
    }
    const [c = { pending: 0, approved: 0 }] = await sql<{ pending: number; approved: number }[]>`
      SELECT count(*) FILTER (WHERE a.status = 'komisyon_bekliyor')::int AS pending,
             count(*) FILTER (WHERE a.status = 'komisyon_onayladi' AND i.application_id IS NULL)::int AS approved
      FROM applications a LEFT JOIN bureau_dispatch_items i ON i.application_id = a.id`;
    return reply(`Komisyon onayı bekleyen: <b>${c.pending}</b>\nOnaylanıp staj bürosuna gönderilmemiş: <b>${c.approved}</b>`);
  }

  return reply(HELP);
}

export function formatNotification(n: { title: string; body: string; link: string | null }, publicUrl?: string): string {
  let html = `<b>${escapeHtml(n.title)}</b>\n\n${escapeHtml(n.body)}`;
  if (n.link && publicUrl) {
    const href = publicUrl.replace(/\/+$/, '') + n.link;
    html += `\n\n<a href="${escapeHtml(href).replace(/"/g, '&quot;')}">Sistemde aç</a>`;
  }
  return html;
}

/** Yeniden deneme beklemesi: 30 sn, 1 dk, 2 dk, 4 dk… */
export function backoffMs(attempt: number, retryAfterSec?: number): number {
  return Math.max((retryAfterSec ?? 0) * 1000, 30_000 * 2 ** Math.max(0, attempt - 1));
}

/**
 * Kuyruktaki (telegram_status = 'bekliyor', zamanı gelmiş) bildirimleri iletir.
 * Her kayıt 2 dakikalığına "kiralanır"; böylece aynı anda çalışan ikinci bir süreç onu tekrar göndermez.
 */
export async function deliverPending(
  sql: Sql,
  client: TelegramClient,
  opts: { publicUrl?: string; limit?: number; log?: (msg: string, err?: unknown) => void } = {},
): Promise<{ sent: number; failed: number }> {
  // Kuyruk zamanları veritabanı saatiyle (now()) tutulur.
  const batch = await sql<{ id: string; userId: string; title: string; body: string; link: string | null; attempts: number; chatId: string | null }[]>`
    UPDATE notifications n SET telegram_next_at = now() + interval '2 minutes', telegram_attempts = n.telegram_attempts + 1
    FROM users u
    WHERE u.id = n.user_id AND n.id IN (
      SELECT id FROM notifications
      WHERE telegram_status = 'bekliyor' AND telegram_next_at <= now()
      ORDER BY created_at LIMIT ${opts.limit ?? 20} FOR UPDATE SKIP LOCKED)
    RETURNING n.id, n.user_id AS "userId", n.title, n.body, n.link, n.telegram_attempts AS attempts, u.telegram_chat_id AS "chatId"`;

  let sent = 0;
  let failed = 0;
  for (const n of batch) {
    if (!n.chatId) {
      await sql`UPDATE notifications SET telegram_status = 'yok', telegram_next_at = NULL WHERE id = ${n.id}`;
      continue;
    }
    try {
      await client.sendMessage(n.chatId, formatNotification(n, opts.publicUrl));
      const status = client.kind === 'bot' ? 'gonderildi' : 'kaydedildi';
      await sql`UPDATE notifications SET telegram_status = ${status}, telegram_sent_at = now(), telegram_next_at = NULL, telegram_error = NULL WHERE id = ${n.id}`;
      sent++;
    } catch (err) {
      failed++;
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const tg = err instanceof TelegramApiError ? err : null;
      opts.log?.(`Telegram iletimi başarısız (${n.id})`, err);
      if (tg?.permanent) {
        // Bot engellendi ya da sohbet yok: bağlantıyı kaldır, kullanıcı sistem içinden yeniden bağlayabilir.
        await sql`UPDATE notifications SET telegram_status = 'hata', telegram_error = ${msg}, telegram_next_at = NULL WHERE id = ${n.id}`;
        await unlink(sql, { chatId: n.chatId });
      } else if (n.attempts >= MAX_ATTEMPTS) {
        await sql`UPDATE notifications SET telegram_status = 'hata', telegram_error = ${msg}, telegram_next_at = NULL WHERE id = ${n.id}`;
      } else {
        const waitMs = backoffMs(n.attempts, tg?.retryAfter);
        await sql`UPDATE notifications SET telegram_error = ${msg}, telegram_next_at = now() + ${waitMs} * interval '1 millisecond' WHERE id = ${n.id}`;
      }
    }
  }
  return { sent, failed };
}
