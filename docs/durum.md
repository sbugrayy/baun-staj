# Durum

Her PR bu belgeyi günceller: biten işi "Tamam"a taşı, yeni açık işi ve VPS'e gereken adımı ekle.
Son güncelleme: 2026-12-17.

## Açık PR'lar

| PR | Konu | Not |
| --- | --- | --- |
| #11 | RAG sohbet asistanı (göç `009_sohbet_asistani`) | Birleştirme onayı bekliyor. Evren `/embeddings` ve `/rerank` biçimi doğrulanamadı (hata olursa metin aramasına düşer). |
| #12 | Ön kontrol v1.0: hocanın EK-1 denetim kuralları (M00–M26) + E01–E10 | Göç adı `008_belge_denetimi.sql`, `main`'deki `008_defter_son_teslim_sicil_ai.sql` ile çakışıyor; birleştirmeden önce yeniden numaralanmalı. |
| (bu PR) | CLAUDE.md, docs/, graphify, proje eklentileri | |

## VPS (157.173.119.163:8080, `~/baun-staj`)

- PR #8, #9, #10 birleşti ama VPS'e çekilmedi: `git pull && docker compose up -d --build`.
- Eksik ortam değerleri: `TELEGRAM_BOT_TOKEN` ve `PUBLIC_URL` (Buğra @BotFather'dan alacak), Google servis hesabı
  (`GOOGLE_SHEETS_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`). Yokken ilgili modüller deneme modunda çalışır.
- Evren anahtarı `.env`'de, şartlar onaylı, `LLM_PROVIDER=openai`. 2026-27 takvimi canlıda onaylandı.

## Bekleyen işler

- İmzalı EK-1'in öğrenciye dönmesi.
- Okul hesabıyla giriş (Microsoft Entra ID / OIDC); şimdilik mock.
- Gerçek defter/form/Excel örnekleri gelince sahte belgeleri onlardan çoğaltmak.
- Hocadan gelecek geçmiş soru-cevapları asistana eklemek.

## Tamam (birleşti)

PR #1 iskelet · #2 VPS kurulumu · #3 .env CRLF temizliği · #4 akademik takvimden başvuru penceresi · #5 takvim yalnız butonla ·
#6 staj bürosuna toplu gönderim · #7 Telegram · #8 staj defteri + sicil fişi arşivi · #9 Google Sheets + evrak
bağlantıları · #10 defter son teslim 31 Ekim, taranmış defter, sicil fişi AI, 7 ek kural.
