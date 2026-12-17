-- Telegram bildirimleri: hesap bağlama kodları ve bildirim başına iletim durumu.
-- Sistem içi bildirim (notifications) ana kayıttır; Telegram aynı kaydı ayrıca iletir.

ALTER TABLE users
  ADD COLUMN telegram_username  text,
  ADD COLUMN telegram_linked_at timestamptz;
CREATE UNIQUE INDEX users_telegram_chat ON users (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

-- Kullanıcının bota "/start KOD" ile kendini tanıtması için tek kullanımlık kısa süreli kod.
CREATE TABLE telegram_link_codes (
  code        text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX telegram_link_codes_user ON telegram_link_codes (user_id);

-- yok: kullanıcının Telegram'ı bağlı değildi; bekliyor: kuyrukta; gonderildi: Bot API kabul etti;
-- kaydedildi: bot anahtarı yok, mesaj STORAGE_DIR/telegram-outbox.jsonl'e yazıldı (mock); hata: denemeler tükendi.
ALTER TABLE notifications
  ADD COLUMN telegram_status   text NOT NULL DEFAULT 'yok'
    CHECK (telegram_status IN ('yok', 'bekliyor', 'gonderildi', 'kaydedildi', 'hata')),
  ADD COLUMN telegram_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN telegram_next_at  timestamptz,
  ADD COLUMN telegram_sent_at  timestamptz,
  ADD COLUMN telegram_error    text;
CREATE INDEX notifications_telegram_queue ON notifications (telegram_next_at) WHERE telegram_status = 'bekliyor';
