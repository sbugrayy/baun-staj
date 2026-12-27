import { type Role, ROLE_LABELS } from '@baun-staj/shared';
import type { Config } from '../config.js';
import { PASSWORD_LINK_HOURS, REGISTRATION_HOURS, RESET_LINK_HOURS } from '../lib/accounts.js';
import type { Mailer } from './mailer.js';

/**
 * Hesap e-postaları: öğrenci kaydı, akademisyen daveti, parola yenileme. Bağlantı yalnız PUBLIC_URL'den kurulur;
 * isteğin Host başlığına güvenilseydi saldırgan kurbana kendi sitesine giden bir bağlantı gönderebilirdi.
 */
export class AccountMailer {
  /** Kapalıyken kayıt ve parola yenileme sunulmaz, yönetici bağlantıyı elle iletir. */
  readonly ready: boolean;
  private readonly base: string;

  constructor(
    cfg: Config,
    private readonly mailer: Mailer,
  ) {
    this.base = (cfg.PUBLIC_URL ?? '').replace(/\/+$/, '');
    // Üretimde SMTP yoksa e-posta diske yazılır: kimseye ulaşmaz ve parola bağlantısı dosyada kalırdı
    this.ready = this.base !== '' && (mailer.kind === 'smtp' || cfg.NODE_ENV !== 'production');
  }

  registration(to: string, path: string) {
    return this.send(to, 'Staj Sistemi kaydınızı tamamlayın', [
      'Merhaba,',
      `Bu e-posta adresiyle BAÜ Bilgisayar Mühendisliği Staj Sistemi'ne kayıt istendi. Parolanızı belirleyip kaydı tamamlamak için ${REGISTRATION_HOURS} saat içinde açın:`,
      this.base + path,
      'Bu isteği siz yapmadıysanız bir şey yapmanız gerekmez; hesap açılmaz.',
    ]);
  }

  registrationRefused(to: string) {
    return this.send(to, 'Staj Sistemi kaydınız açılamadı', [
      'Merhaba,',
      'Bu adres ya da öğrenci numaranız için Staj Sistemi\'nde zaten bir kayıt var, ama bu adresle kullanılamıyor (başka bir adresle açılmış ya da kapatılmış).',
      'Kaydı daha önce başka bir adresle açtırdıysanız o adresle girin. Değilse Staj Komisyonu\'na başvurun.',
    ]);
  }

  invite(user: { email: string; fullName: string; role: Role }, path: string) {
    return this.send(user.email, 'Staj Sistemi davetiniz', [
      `Sayın ${user.fullName},`,
      `BAÜ Bilgisayar Mühendisliği Staj Sistemi'nde sizin için bir hesap açıldı (rol: ${ROLE_LABELS[user.role]}). Parolanızı belirleyip girmek için ${PASSWORD_LINK_HOURS} saat içinde açın:`,
      this.base + path,
      `Süre dolarsa ${this.base} adresinde "Parolamı unuttum" ile yeni bağlantı alabilirsiniz.`,
    ]);
  }

  reset(user: { email: string; fullName: string }, path: string) {
    return this.send(user.email, 'Staj Sistemi parola yenileme', [
      `Sayın ${user.fullName},`,
      `Staj Sistemi'ndeki hesabınız için parola bağlantısı istendi. Yeni parolanızı belirlemek için ${RESET_LINK_HOURS} saat içinde açın:`,
      this.base + path,
      'Bu isteği siz yapmadıysanız bir şey yapmanız gerekmez; parolanız değişmez.',
    ]);
  }

  private async send(to: string, subject: string, paragraphs: string[]): Promise<void> {
    const text = [...paragraphs, 'Bu e-posta BAÜ Staj Sistemi tarafından gönderilmiştir.'].join('\n\n');
    await this.mailer.send({ to, subject, text, attachments: [] });
  }
}
