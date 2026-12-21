-- Ön kontrol arka plan işi: öğrenci "Ön kontrole gönder"e basınca başvuru 'on_kontrolde' olur, AI kontrolü
-- sunucu içindeki kuyrukta çalışır. Sunucu yeniden başlarsa yarım kalan iş check_started_at'e bakılarak yeniden alınır.
ALTER TABLE applications DROP CONSTRAINT applications_status_check;
ALTER TABLE applications
  ADD CONSTRAINT applications_status_check CHECK (status IN (
    'taslak', 'on_kontrolde', 'on_kontrol_hatasi', 'ai_geri_cevirdi', 'komisyon_bekliyor', 'duzeltme_istendi',
    'komisyon_onayladi', 'komisyon_reddetti'));

ALTER TABLE applications
  ADD COLUMN check_requested_at timestamptz,
  ADD COLUMN check_started_at   timestamptz,
  ADD COLUMN check_attempts     integer NOT NULL DEFAULT 0,
  ADD COLUMN check_error        text;

CREATE INDEX applications_check_queue ON applications (check_requested_at) WHERE status = 'on_kontrolde';
