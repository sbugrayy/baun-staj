import type { Sql } from '../db.js';
import { onNotification } from '../lib/notify.js';
import type { TelegramClient } from './client.js';
import { deliverPending, handleUpdate } from './service.js';

interface Logger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

/**
 * Sunucu içinde iki döngü çalıştırır:
 *  - iletim: kuyruktaki bildirimleri gönderir (yeni bildirimde hemen, ayrıca 15 sn'de bir yeniden denemeler için);
 *  - dinleme: bot anahtarı varsa getUpdates (long polling) ile /start, /durum, /ayril komutlarını alır.
 * Webhook kullanılmaz: long polling dışarıya açık port ve alan adı gerektirmez, yerelde de çalışır.
 */
export class TelegramWorker {
  private stopped = false;
  private abort = new AbortController();
  private timer?: NodeJS.Timeout;
  private delivering: Promise<void> | null = null;
  private again = false;
  private off?: () => void;

  constructor(
    private readonly sql: Sql,
    private readonly client: TelegramClient,
    private readonly opts: { publicUrl?: string; polling: boolean; log: Logger; now?: () => Date },
  ) {}

  private now() {
    return this.opts.now?.() ?? new Date();
  }

  start(): void {
    this.off = onNotification(() => this.kick());
    this.timer = setInterval(() => this.kick(), 15_000);
    this.kick();
    if (this.client.kind === 'bot' && this.opts.polling) void this.poll();
    this.opts.log.info({ mode: this.client.kind, polling: this.opts.polling }, 'Telegram bildirimleri etkin');
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.off?.();
    clearInterval(this.timer);
    this.abort.abort();
    await this.delivering;
  }

  /** İletimi tetikler; çalışıyorsa bittikten sonra bir tur daha döner. */
  kick(): void {
    if (this.stopped) return;
    if (this.delivering) {
      this.again = true;
      return;
    }
    this.delivering = (async () => {
      do {
        this.again = false;
        try {
          for (;;) {
            const r = await deliverPending(this.sql, this.client, {
              publicUrl: this.opts.publicUrl,
              log: (msg, err) => this.opts.log.warn({ err }, msg),
            });
            if (r.sent + r.failed < 20) break;
          }
        } catch (err) {
          this.opts.log.warn({ err }, 'Telegram iletim turu başarısız');
        }
      } while (this.again && !this.stopped);
      this.delivering = null;
    })();
  }

  private async poll(): Promise<void> {
    const [row] = await this.sql<{ value: number }[]>`SELECT value FROM settings WHERE key = 'telegram_update_offset'`;
    let offset = Number(row?.value ?? 0);
    let failures = 0;
    while (!this.stopped) {
      try {
        const updates = await this.client.getUpdates(offset, 30, this.abort.signal);
        failures = 0;
        for (const u of updates) {
          offset = u.update_id + 1;
          try {
            await handleUpdate(this.sql, this.client, u, this.now());
          } catch (err) {
            this.opts.log.warn({ err }, 'Telegram mesajı işlenemedi');
          }
        }
        if (updates.length) {
          await this.sql`
            INSERT INTO settings (key, value) VALUES ('telegram_update_offset', ${this.sql.json(offset)})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
        }
      } catch (err) {
        if (this.stopped) return;
        failures++;
        this.opts.log.warn({ err }, 'Telegram getUpdates başarısız');
        await new Promise((r) => setTimeout(r, Math.min(60_000, 2_000 * 2 ** failures)));
      }
    }
  }
}
