-- Komisyon onayından sonra staj bürosuna toplu gönderim (EK-3 listesi + onaylı EK-1/EK-1A).
-- Mail yalnızca staj bürosuna gider; öğrenciye bildirim sistem içi (ve sonra Telegram).

CREATE TABLE bureau_dispatches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by      uuid NOT NULL REFERENCES users(id),
  recipient       text NOT NULL,
  cc              text,
  subject         text NOT NULL,
  body            text NOT NULL,
  -- gonderildi: SMTP ile iletildi; kaydedildi: SMTP yok, .eml dosyası olarak saklandı (mock)
  status          text NOT NULL DEFAULT 'hazirlaniyor' CHECK (status IN ('hazirlaniyor', 'gonderildi', 'kaydedildi', 'hata')),
  transport       text,
  message_id      text,
  error           text,
  excel_path      text,
  eml_path        text,
  attempts        integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz
);
CREATE INDEX bureau_dispatches_created ON bureau_dispatches (created_at DESC);

-- Bir başvuru staj bürosuna bir kez iletilir; hatalı gönderim aynı kayıtla yeniden denenir.
CREATE TABLE bureau_dispatch_items (
  dispatch_id     uuid NOT NULL REFERENCES bureau_dispatches(id) ON DELETE CASCADE,
  application_id  uuid NOT NULL UNIQUE REFERENCES applications(id),
  row_no          integer NOT NULL,
  -- EK-3 satırının kaynağı: öğrencinin yüklediği xlsx mi, başvuru formu mu
  ek3_source      text NOT NULL CHECK (ek3_source IN ('xlsx', 'form')),
  ek1_kind        text CHECK (ek1_kind IN ('ek1', 'ek1a')),
  PRIMARY KEY (dispatch_id, application_id)
);
