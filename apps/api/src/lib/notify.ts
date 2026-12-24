import type { Sql } from '../db.js';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Yeni bildirim yazıldığında çağrılır (Telegram iletimini hemen başlatmak için). */
export function onNotification(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn();
}

/**
 * Sistem içi bildirim yazar. Kullanıcının Telegram'ı bağlıysa kayıt Telegram kuyruğuna da girer
 * (telegram_status = 'bekliyor'); iletimi TelegramWorker yapar. Mail yalnızca staj bürosu ve onaylı EK-1 içindir.
 */
export async function notify(sql: Sql, userId: string, title: string, body: string, link?: string): Promise<void> {
  await sql`
    INSERT INTO notifications (user_id, title, body, link, telegram_status, telegram_next_at)
    SELECT id, ${title}, ${body}, ${link ?? null},
           CASE WHEN telegram_chat_id IS NULL THEN 'yok' ELSE 'bekliyor' END,
           CASE WHEN telegram_chat_id IS NULL THEN NULL ELSE now() END
    FROM users WHERE id = ${userId}`;
  emit();
}

export async function notifyRole(sql: Sql, role: string, title: string, body: string, link?: string): Promise<void> {
  await sql`
    INSERT INTO notifications (user_id, title, body, link, telegram_status, telegram_next_at)
    SELECT id, ${title}, ${body}, ${link ?? null},
           CASE WHEN telegram_chat_id IS NULL THEN 'yok' ELSE 'bekliyor' END,
           CASE WHEN telegram_chat_id IS NULL THEN NULL ELSE now() END
    FROM users WHERE role = ${role} AND active`;
  emit();
}
