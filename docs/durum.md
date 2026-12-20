# Durum

Her PR bu belgeyi günceller: biten işi "Tamam"a taşı, yeni açık işi ve VPS'e gereken adımı ekle.
Son güncelleme: 2026-12-20.

## Açık PR'lar

| PR | Konu | Not |
| --- | --- | --- |
| (bu PR) | agy model tercihi, durum.md güncellemesi | |

## VPS (157.173.119.163:8080, `~/baun-staj`)

- VPS canlıda, 2026-12-20 itibarıyla main'in son hâli çekili (PR #15 dahil).
- Eksik ortam değerleri: `TELEGRAM_BOT_TOKEN` ve `PUBLIC_URL` (Buğra @BotFather'dan alacak), Google servis hesabı
  (`GOOGLE_SHEETS_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`). Yokken ilgili modüller deneme modunda çalışır.
- Evren anahtarı `.env`'de, şartlar onaylı, `LLM_PROVIDER=openai`. 2026-27 takvimi canlıda onaylandı.

## Bekleyen işler

- agy orkestrası (`AGENTS.md`, `docs/orkestra.md`, `.opencode/agent/analyst.md`) kuruldu; agy 1.6.1 Buğra'nın PC'sinde
  girişli, `gemini-4-neon-high` ile duman testi geçti (41 sn, ~40k token). Analist modeli seçilmedi (NVIDIA NIM isteğe
  bağlı). `doctor.mjs` CLAUDE.md bölümünü arar; talimatlar bilerek `docs/orkestra.md`'de, o satırın FAIL olması beklenir.

- Evren `/embeddings` ve `/rerank` uçlarının biçimi canlıda doğrulanmalı (hata olursa asistan metin aramasına düşer).

- İmzalı EK-1'in öğrenciye dönmesi.
- Okul hesabıyla giriş (Microsoft Entra ID / OIDC); şimdilik mock.
- Gerçek defter/form/Excel örnekleri gelince sahte belgeleri onlardan çoğaltmak.
- Hocadan gelecek geçmiş soru-cevapları asistana eklemek.

## Tamam (birleşti)

PR #1 iskelet · #2 VPS kurulumu · #3 .env CRLF temizliği · #4 akademik takvimden başvuru penceresi · #5 takvim yalnız butonla ·
#6 staj bürosuna toplu gönderim · #7 Telegram · #8 staj defteri + sicil fişi arşivi · #9 Google Sheets + evrak
bağlantıları · #10 defter son teslim 31 Ekim, taranmış defter, sicil fişi AI, 7 ek kural ·
#11 RAG sohbet asistanı (göç `009_sohbet_asistani`) · #12 ön kontrol v1.0: hocanın EK-1 denetim kuralları M00–M26 +
E01–E10 (göç `009_belge_denetimi`) · #13 CLAUDE.md, docs/, graphify · #14 asistan testi düzeltmesi ·
#15 agy orkestrası, kurulum.md çakışma düzeltmesi.
