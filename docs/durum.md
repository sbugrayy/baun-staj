# Durum

Her PR bu belgeyi günceller: biten işi "Tamam"a taşı, yeni açık işi ve VPS'e gereken adımı ekle.
Son güncelleme: 2026-12-21.

## Açık PR'lar

| PR | Konu | Not |
| --- | --- | --- |
| (bu PR) | Yüklenen dosyaların kalıcı birime yazılması (`STORAGE_DIR`), asistan zaman aşımı 90→180 sn | VPS'e çekilip seed yeniden çalışmalı |

## VPS (157.173.119.163:8080, `~/baun-staj`)

- VPS'te PR #17'ye kadar her şey çekili, seed çalıştı (2026-12-20).
- **Kalıcı depolama hatası (2026-12-21 canlı testinde bulundu):** `.env`'deki `STORAGE_DIR=./storage` env_file ile
  Dockerfile'daki `/data/storage`'ı eziyordu; yüklenen her dosya container içine yazılıp her `--build`'de siliniyordu
  (canlıda bu yüzden örnek dosyalar "yoktu"). Bu PR compose'da `STORAGE_DIR: /data/storage` sabitler. Çektikten sonra:
  `git pull && docker compose up -d --build && docker compose exec api node dist/scripts/seed.js` (seed örnek
  dosyaları kalıcı birime yeniden yazar). Düzeltmeden önce yüklenen dosyalar kalıcı olarak kayıptır: 12-20 E2E
  kayıtlarının (Ayşe EK-1, Mehmet EK-1/EK-3, defter, sicil fişi) ve staj bürosu Excel'inin indirmesi 404 verir.
- Asistan canlıda 90 sn'de "The operation was aborted due to timeout" ile düşüyordu (gemma-4-31b yavaş). Varsayılan
  `LLM_TIMEOUT_MS` 180 sn oldu; VPS `.env`'inde `LLM_TIMEOUT_MS=90000` varsa 180000 yapılmalı.
- Canlıdaki eski örnek kayıtlar seed değişikliğinden etkilenmez: Zeynep 19 gün, Elif haftada 2 gün ve sınav haftasıyla
  çakışan tarihlerle durur. Temiz örnek isteniyorsa o başvurular elle silinip seed yeniden çalıştırılır (Buğra'nın kararı).
- 2026-12-20 canlı testinde oluşan kayıtlar ("E2E test" gerekçeli): Ayşe Yılmaz Staj-I (onaylı, staj bürosuna
  iletildi, .eml), Mehmet Kaya Staj-II 06.07–03.08.2026 (defter kabul, sicil fişi yüklü, süre 15.01.2027'ye uzatıldı),
  bir deneme Sheets aktarımı (dosya modu). İstenirse silinebilir.
- Eksik ortam değerleri: `TELEGRAM_BOT_TOKEN` ve `PUBLIC_URL` (Buğra @BotFather'dan alacak), Google servis hesabı
  (`GOOGLE_SHEETS_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`). Yokken ilgili modüller deneme modunda çalışır.
- Evren anahtarı `.env`'de, şartlar onaylı, `LLM_PROVIDER=openai`. 2026-27 takvimi canlıda onaylandı.

## Bekleyen işler

- AI ön kontrolü canlıda 2,5–3 dk sürüyor ve istek o kadar açık kalıyor; uzarsa arka plan işine (pg-boss) taşınmalı.
- Asistan Cumartesi sorusunda yönerge metnini ("komisyon onayına bağlı") öne çıkarabiliyor; SSS netleştirildi,
  canlıda "Yeniden indeksle" sonrası tekrar bakılmalı.

- agy orkestrası (`AGENTS.md`, `docs/orkestra.md`, `.opencode/agent/analyst.md`) kuruldu; agy 1.6.1 Buğra'nın PC'sinde
  girişli, `gemini-4-neon-high` ile duman testi geçti (41 sn, ~40k token). Analist modeli seçilmedi (NVIDIA NIM isteğe
  bağlı). `doctor.mjs` CLAUDE.md bölümünü arar; talimatlar bilerek `docs/orkestra.md`'de, o satırın FAIL olması beklenir.
- `docs/kurulum.md`'deki commit edilmiş birleştirme çakışması giderildi (5d Sheets, 5e Sohbet asistanı).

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
E01–E10 (göç `009_belge_denetimi`) · #13 CLAUDE.md, docs/, graphify · #14 asistan testi · #15 agy orkestrası ·
#17 canlı uçtan uca test düzeltmeleri + Playwright duman testi.
