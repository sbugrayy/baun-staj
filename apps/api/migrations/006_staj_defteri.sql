-- Staj sonrası: öğrencinin yüklediği staj defteri (PDF), AI özet/uyarı raporları ve işyerinin sicil fişi arşivi.
-- AI defteri kabul ya da reddetmez; kabul edilen gün sayısına komisyon karar verir.

CREATE TABLE logbooks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'komisyon_bekliyor'
                    CHECK (status IN ('komisyon_bekliyor', 'duzeltme_istendi', 'kabul', 'ret')),
  original_name   text NOT NULL,
  size_bytes      integer NOT NULL,
  page_count      integer,
  storage_path    text NOT NULL,
  -- Öğrencinin kaçıncı yüklemesi (düzeltme sonrası yeniden yükleme sayılır)
  version         integer NOT NULL DEFAULT 1,
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  accepted_days   integer CHECK (accepted_days IS NULL OR accepted_days >= 0),
  decision_note   text,
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz
);
CREATE INDEX logbooks_status ON logbooks (status, uploaded_at);

-- Her AI incelemesi ayrı satır: yeniden yükleme ya da komisyonun "yeniden incele" demesi yeni rapor üretir.
CREATE TABLE logbook_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  logbook_id  uuid NOT NULL REFERENCES logbooks(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  report      jsonb NOT NULL,
  model       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX logbook_reviews_logbook ON logbook_reviews (logbook_id, created_at DESC);

-- Sicil fişi: işyeri doldurur, bölüme kapalı zarfla (ya da posta/e-posta) ulaşır; komisyon ya da staj bürosu tarar ve yükler.
-- Öğrenci dosyayı göremez, yalnızca ulaştığını görür.
CREATE TABLE evaluation_forms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
  received_via    text NOT NULL CHECK (received_via IN ('kapali_zarf', 'posta', 'eposta', 'elden')),
  received_on     date NOT NULL,
  -- İşyerinin genel değerlendirmesi (fişte yazan), isteğe bağlı
  employer_result text CHECK (employer_result IN ('olumlu', 'olumsuz')),
  note            text,
  original_name   text NOT NULL,
  mime_type       text NOT NULL,
  size_bytes      integer NOT NULL,
  storage_path    text NOT NULL,
  uploaded_by     uuid NOT NULL REFERENCES users(id),
  uploaded_at     timestamptz NOT NULL DEFAULT now()
);
