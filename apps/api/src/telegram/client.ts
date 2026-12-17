import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from '../config.js';

/** Telegram Bot API'nin kullandığımız alt kümesi. */
export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number | string; type: string; username?: string; first_name?: string };
    from?: { id: number; username?: string; first_name?: string };
  };
}

export interface TelegramClient {
  /** bot: gerçek Bot API. dosya: anahtar yok, mesajlar STORAGE_DIR/telegram-outbox.jsonl'e yazılır. */
  readonly kind: 'bot' | 'dosya';
  sendMessage(chatId: string, html: string): Promise<void>;
  getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TelegramUpdate[]>;
  getMe(): Promise<{ username: string }>;
}

/** Bot API hatası. code 403: kullanıcı botu engelledi; 429: hız sınırı (retryAfter sn). */
export class TelegramApiError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
  /** Yeniden denemenin anlamı olmayan hatalar: sohbet yok, bot engellendi. */
  get permanent(): boolean {
    return this.code === 403 || (this.code === 400 && /chat not found|user is deactivated/i.test(this.message));
  }
}

export class BotApiClient implements TelegramClient {
  readonly kind = 'bot' as const;

  constructor(
    private readonly token: string,
    private readonly base = 'https://api.telegram.org',
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, body: unknown, timeoutMs = 20_000, signal?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await this.fetchImpl(`${this.base}/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const data = (await res.json().catch(() => null)) as
      | { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } }
      | null;
    if (!data?.ok) {
      // Anahtar URL'de olduğu için hata iletisine URL konmaz.
      throw new TelegramApiError(data?.error_code ?? res.status, data?.description ?? `HTTP ${res.status}`, data?.parameters?.retry_after);
    }
    return data.result as T;
  }

  async sendMessage(chatId: string, html: string): Promise<void> {
    await this.call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TelegramUpdate[]> {
    return this.call('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message'] }, (timeoutSec + 10) * 1000, signal);
  }

  getMe(): Promise<{ username: string }> {
    return this.call('getMe', {});
  }
}

/**
 * Bot anahtarı yokken kullanılır: her mesaj bir JSON satırı olarak
 * STORAGE_DIR/telegram-outbox.jsonl dosyasına eklenir. Gelen mesaj olmaz;
 * hesap bağlama arayüzdeki "benzet" düğmesiyle yapılır.
 */
export class FileTelegramClient implements TelegramClient {
  readonly kind = 'dosya' as const;
  constructor(private readonly dir: string) {}

  async sendMessage(chatId: string, html: string): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await appendFile(path.join(this.dir, 'telegram-outbox.jsonl'), JSON.stringify({ at: new Date().toISOString(), chatId, html }) + '\n');
  }

  async getUpdates(): Promise<TelegramUpdate[]> {
    return [];
  }

  async getMe() {
    return { username: '' };
  }
}

export function createTelegramClient(cfg: Config): TelegramClient {
  if (cfg.TELEGRAM_BOT_TOKEN) return new BotApiClient(cfg.TELEGRAM_BOT_TOKEN, cfg.TELEGRAM_API_BASE);
  return new FileTelegramClient(cfg.STORAGE_DIR);
}
