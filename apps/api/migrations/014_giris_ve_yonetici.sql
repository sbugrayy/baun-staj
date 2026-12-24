-- Parolalı giriş, veritabanında tutulan oturumlar ve tek yönetici hesabı.

-- Yönetici, komisyonun bütün yetkilerine sahip (role = 'komisyon') ve ayrıca hesapları yöneten tek kişidir.
-- Yalnız sunucudaki dist/scripts/yonetici.js açar; arayüzden yönetici yapılamaz.
ALTER TABLE users
  ADD COLUMN is_admin        boolean NOT NULL DEFAULT false,
  ADD COLUMN active          boolean NOT NULL DEFAULT true,
  -- scrypt özeti; NULL ise kullanıcı henüz parola belirlememiştir ve giremez
  ADD COLUMN password_hash   text,
  ADD COLUMN password_set_at timestamptz,
  ADD COLUMN last_login_at   timestamptz,
  ADD CONSTRAINT users_admin_komisyon CHECK (NOT is_admin OR (role = 'komisyon' AND active));
CREATE UNIQUE INDEX users_tek_yonetici ON users (is_admin) WHERE is_admin;
CREATE UNIQUE INDEX users_email_kucuk ON users (lower(email));

-- Çerezde rastgele bir anahtar durur, burada yalnız SHA-256 özeti (veritabanı sızsa da oturum açılamaz).
CREATE TABLE sessions (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expires ON sessions (expires_at);

-- Tek kullanımlık parola belirleme bağlantısı; kullanıcı başına yalnız sonuncusu geçerlidir.
CREATE TABLE password_links (
  user_id     uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Hesap denetim izi (yönetici panelinde görünür, 90 gün saklanır)
CREATE TABLE account_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  type        text NOT NULL,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_events_created ON account_events (created_at DESC);
