-- Komisyonun başvuru listesini Google Sheets'e aktarma kayıtları.
-- dosya: servis hesabı yokken tablo yerine STORAGE_DIR/sheets-outbox'a JSON yazıldı (deneme modu).

CREATE TABLE sheet_exports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by  uuid NOT NULL REFERENCES users(id),
  mode        text NOT NULL CHECK (mode IN ('google', 'dosya')),
  status      text NOT NULL CHECK (status IN ('tamam', 'hata')),
  tab         text NOT NULL,
  filter      text,
  row_count   integer NOT NULL DEFAULT 0,
  target      text,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sheet_exports_created ON sheet_exports (created_at DESC);
