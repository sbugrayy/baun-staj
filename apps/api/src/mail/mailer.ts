import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Config } from '../config.js';

export interface MailAttachment {
  filename: string;
  /** Diskteki dosya ya da bellekteki içerik. */
  path?: string;
  content?: Buffer;
  contentType?: string;
}

export interface MailMessage {
  to: string;
  cc?: string;
  subject: string;
  text: string;
  attachments: MailAttachment[];
}

export interface SendResult {
  /** smtp: gerçekten gönderildi. dosya: SMTP yok, .eml olarak kaydedildi. */
  transport: 'smtp' | 'dosya';
  messageId: string;
  emlPath?: string;
}

export interface Mailer {
  readonly kind: 'smtp' | 'dosya';
  send(msg: MailMessage): Promise<SendResult>;
}

/** Gerçek SMTP gönderici (okulun ya da bölümün posta sunucusu). */
export class SmtpMailer implements Mailer {
  readonly kind = 'smtp' as const;
  private readonly transporter;

  constructor(private readonly cfg: Config) {
    this.transporter = nodemailer.createTransport({
      host: cfg.SMTP_HOST,
      port: cfg.SMTP_PORT,
      secure: cfg.SMTP_SECURE,
      auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS } : undefined,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000,
    });
  }

  async send(msg: MailMessage): Promise<SendResult> {
    const info = await this.transporter.sendMail({ from: this.cfg.MAIL_FROM, ...msg });
    return { transport: 'smtp', messageId: info.messageId };
  }
}

/**
 * SMTP yapılandırılmamışken kullanılır: e-postayı tam haliyle (ekler dahil)
 * STORAGE_DIR/outbox/*.eml olarak kaydeder. Dosya Outlook/Thunderbird ile açılabilir.
 */
export class FileMailer implements Mailer {
  readonly kind = 'dosya' as const;
  private readonly transporter = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });

  constructor(
    private readonly cfg: Config,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  async send(msg: MailMessage): Promise<SendResult> {
    const info = await this.transporter.sendMail({ from: this.cfg.MAIL_FROM, ...msg });
    const dir = path.resolve(this.cfg.STORAGE_DIR, 'outbox');
    await mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const emlPath = path.join(dir, `${stamp}-${info.messageId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24)}.eml`);
    await writeFile(emlPath, info.message as Buffer);
    this.log(`SMTP ayarlı değil; e-posta ${emlPath} dosyasına kaydedildi (alıcı: ${msg.to})`);
    return { transport: 'dosya', messageId: info.messageId, emlPath };
  }
}

export function createMailer(cfg: Config, log?: (msg: string) => void): Mailer {
  return cfg.SMTP_HOST ? new SmtpMailer(cfg) : new FileMailer(cfg, log);
}
