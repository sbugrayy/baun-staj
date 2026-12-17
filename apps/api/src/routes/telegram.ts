import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';
import { HttpError } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { createLinkCode, handleUpdate, unlink } from '../telegram/service.js';

export async function telegramRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const client = deps.telegram!;
  let botUsername: string | null = cfg.TELEGRAM_BOT_USERNAME ?? null;

  async function username(): Promise<string | null> {
    if (botUsername || client.kind !== 'bot') return botUsername;
    try {
      botUsername = (await client.getMe()).username || null;
    } catch (err) {
      app.log.warn({ err }, 'Telegram getMe başarısız');
    }
    return botUsername;
  }

  async function status(userId: string) {
    const [u] = await sql<{ linked: boolean; username: string | null; linkedAt: string | null }[]>`
      SELECT telegram_chat_id IS NOT NULL AS linked, telegram_username AS username, telegram_linked_at AS "linkedAt"
      FROM users WHERE id = ${userId}`;
    return { mode: client.kind, botUsername: await username(), ...u };
  }

  app.get('/api/telegram', async (req) => status(requireUser(req).id));

  // Bağlama kodu üretir; öğrenci t.me/<bot>?start=KOD bağlantısına dokunur ya da kodu bota yazar.
  app.post('/api/telegram/link', async (req) => {
    const user = requireUser(req);
    const { code, expiresAt } = await createLinkCode(sql, user.id, deps.now());
    const bot = await username();
    return { code, expiresAt, deepLink: bot ? `https://t.me/${bot}?start=${code}` : null, botUsername: bot, mode: client.kind };
  });

  app.delete('/api/telegram/link', async (req) => {
    const user = requireUser(req);
    await unlink(sql, { userId: user.id });
    return status(user.id);
  });

  app.post('/api/telegram/test', async (req) => {
    const user = requireUser(req);
    const s = await status(user.id);
    if (!s.linked) throw new HttpError(409, 'Önce Telegram hesabınızı bağlayın');
    await notify(sql, user.id, 'Telegram bağlantı testi', 'Bu mesajı görüyorsanız staj sistemi bildirimleri Telegram\'a ulaşıyor.', '/bildirimler');
    return { ok: true };
  });

  // Bot anahtarı yokken (deneme ortamı) bota "/start KOD" yazılmasını benzetir.
  app.post('/api/telegram/mock-start', async (req) => {
    const user = requireUser(req);
    if (client.kind !== 'dosya') throw new HttpError(404, 'Gerçek bot etkin; kodu Telegram\'dan gönderin');
    const { code } = z.object({ code: z.string().trim().min(4).max(16) }).parse(req.body);
    await handleUpdate(
      sql,
      client,
      { update_id: 0, message: { message_id: 0, text: `/start ${code}`, chat: { id: `deneme-${user.id}`, type: 'private' }, from: { id: 0, username: 'deneme' } } },
      deps.now(),
    );
    return status(user.id);
  });
}
