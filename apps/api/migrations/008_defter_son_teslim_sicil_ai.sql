-- Defter son teslim tarihi (varsayılan 31 Ekim) ve sicil fişinin AI incelemesi.
-- Sicil fişini öğrenci kapalı zarfla komisyona verir; komisyon zarfı açıp tarar ve yükler.

INSERT INTO settings (key, value) VALUES ('defter_son_teslim', '"10-31"') ON CONFLICT (key) DO NOTHING;

ALTER TABLE evaluation_forms
  ADD COLUMN ai_report      jsonb,
  ADD COLUMN ai_reviewed_at timestamptz;

-- Buğra onayı (2026-12-17): ek kurallar varsayılan açık
INSERT INTO settings (key, value) VALUES ('ek_kurallar', '["E_ISYERI_TARIH", "E_OLUMSUZ_ONCELIK"]') ON CONFLICT (key) DO NOTHING;

-- Komisyon mazereti olan öğrenciye defter süresini uzatabilir
ALTER TABLE applications
  ADD COLUMN logbook_deadline_extended_to date,
  ADD COLUMN logbook_extension_note       text;

-- Komisyon zarfı açarken: kapalı ve mühürlü teslim alındı mı
ALTER TABLE evaluation_forms ADD COLUMN envelope_sealed boolean;

-- Defterin denetlenen metni (PDF metni ya da taranmış defterin AI okuması): aynı işyerindeki defterleri karşılaştırmak için
ALTER TABLE logbooks ADD COLUMN extracted_text text;
