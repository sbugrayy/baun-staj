import type { Sql } from '../db.js';

/**
 * Sistem içi bildirim yazar. Telegram iletimi bu kayıtlar üzerinden ayrı bir
 * iş kuyruğuyla yapılacak (sonraki adım); mail yalnızca staj bürosu ve onaylı
 * EK-1 için kullanılır.
 */
export async function notify(sql: Sql, userId: string, title: string, body: string, link?: string): Promise<void> {
  await sql`INSERT INTO notifications (user_id, title, body, link) VALUES (${userId}, ${title}, ${body}, ${link ?? null})`;
}

export async function notifyRole(sql: Sql, role: string, title: string, body: string, link?: string): Promise<void> {
  await sql`
    INSERT INTO notifications (user_id, title, body, link)
    SELECT id, ${title}, ${body}, ${link ?? null} FROM users WHERE role = ${role}`;
}
