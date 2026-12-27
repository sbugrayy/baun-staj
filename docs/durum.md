# Durum

Her PR bu belgeyi günceller: biten işi "Tamam"a taşı, yeni açık işi ve VPS'e gereken adımı ekle.
Son güncelleme: 2026-12-27.

## Açık PR'lar

| PR | Konu | Not |
| --- | --- | --- |
| (bu PR) | Belgeler yeni sunucuya göre güncellendi | Önce GitHub secret'ları Oracle'a çevrilmeli (`docs/kurulum.md` 7) |

## Canlı (https://staj.bugrayildirim.tr, Oracle `130.162.62.55`, `~/baun-staj`)

- 2026-12-27'de eski VPS'ten taşındı (`docs/kurulum.md` 8). Eski VPS'te API durduruldu, veriler duruyor.
- GitHub secret'ları (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`) Oracle'a çevrilmeden `main`'e PR birleştirilmez: dağıtım eski
  sunucudaki API'yi yeniden açar.
- Kampüs ağından açılış, girişli kullanım ve yeni parola denenmedi (Buğra'dan bekleniyor).

Eski sunucudan kalan notlar (kayıtlar yeni sunucuya aynen geçti):

- Otomatik dağıtım (PR #20, #21) çalışıyor: secret'lar eklendi (2026-12-21), ilk başarılı dağıtım `db4d951` (PR #21).
  `main`'e birleşen her PR CI geçince VPS'e çekilir, derlenir, seed çalışır. Sonuç: Actions → Deploy.
- VPS'te PR #18'e kadar her şey çekili, seed çalıştı (2026-12-21). PR #19 (kayıp dosyalı defter, seed onarımı)
  canlıda: VPS ilk otomatik dağıtımdan önce zaten `e661091`'deydi, API imajı aynı kaldı, seed yeniden çalıştı. Dosyalar artık kalıcı `storage` biriminde
  (`STORAGE_DIR` compose'da sabit), `LLM_TIMEOUT_MS=180000`.
- 2026-12-21 canlı doğrulama: defter AI özeti 2 dk'da tamamlandı, asistan 58 sn'de LLM yanıtı verdi, staj bürosu
  gönderimi (Zeynep, dosya modu) kaydedildi ve Excel indi; EK-1'i kayıp başvuru (Mehmet) 409 ile engellendi.
- PR #18'den önce yüklenen dosyalar kalıcı olarak kayıptır: 12-20 E2E kayıtları (Ayşe EK-1, Mehmet EK-1/EK-3, defter,
  sicil fişi) ve 12-20 staj bürosu Excel'i 404 verir. Örnek bitmiş stajların (Can 2026) dosyalarını bu PR'daki seed
  onarır; Can'ın defter raporu 12-21 testinde dosyasız incelenip boş rapora dönmüştü, seed onu yeniden inceler.
- Zeynep'in örnek başvurusu 12-21 testinde staj bürosuna gönderildi (bekleyenler listesinden çıktı).
- Canlıdaki eski örnek kayıtlar seed değişikliğinden etkilenmez: Zeynep 19 gün, Elif haftada 2 gün ve sınav haftasıyla
  çakışan tarihlerle durur. Temiz örnek isteniyorsa o başvurular komisyon ekranından silinir; silinen örnek seed ile geri gelmez.
- 2026-12-20 canlı testinde oluşan kayıtlar ("E2E test" gerekçeli): Ayşe Yılmaz Staj-I (onaylı, staj bürosuna
  iletildi, .eml), Mehmet Kaya Staj-II 06.07–03.08.2026 (defter kabul, sicil fişi yüklü, süre 15.01.2027'ye uzatıldı),
  bir deneme Sheets aktarımı (dosya modu). İstenirse silinebilir.
- Eksik ortam değerleri: `TELEGRAM_BOT_TOKEN` ve `PUBLIC_URL` (Buğra @BotFather'dan alacak; adımlar `docs/kurulum.md` 5c), Google servis hesabı
  (`GOOGLE_SHEETS_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`), Gmail SMTP (`SMTP_*`, `MAIL_FROM`, `STAJ_BUROSU_EMAIL`; adımlar 5b). Yokken ilgili modüller deneme modunda çalışır.
- 2026-12-25 canlı deneme (sahte Elif kaydı, sonra silindi): silme, geri çekme, onay, süre uzatma, gerçek Evren ile ön kontrol
  (4 dk 14 sn), defter (~30 sn) ve sicil fişi (~50 sn) incelemesi çalıştı. Üç kusur bulundu ve düzeltildi: ücretsiz stajda E07'nin
  EK-2 yok diye "kontrol edilemedi" demesi, fiş defterden önce gelince E09'un kaçması, kaşe metni farklı bölününce D07/D13'ün
  kopya günü kaçırması. E07 düzeltmesi (istem metni) gerçek modelle henüz denenmedi. Yedekten geri yükleme canlıda denenmedi.
- PR #35 canlıya çıkınca kimse giremez; hemen `yonetici.js` çalıştırılmalı (`docs/kurulum.md` 6). HTTPS isteğe bağlı: 6b.
- Evren anahtarı `.env`'de, şartlar onaylı, `LLM_PROVIDER=openai`. 2026-27 takvimi canlıda onaylandı.

## Bekleyen işler

Backend (2026-12-24 taraması, öncelik sırasıyla):

1. **Game jam uygulamasını Oracle'a taşımak** (`jam.bugrayildirim.tr`): kendi reposunda; burada yalnız `infra/kapi/Caddyfile`'daki
   blok açılır. `jam` DNS kaydı 2026-12-27'de henüz yayında değildi.
2. **Yedeklerin sunucu dışına kopyası:** yedekler aynı diskte; disk kaybına karşı düzenli dış kopya yok (isteğe bağlı).

Frontend: tasarımı Buğra onayladı (2026-12-26); bilinen açık iş yok. Açılış takvimi gerçek telefonda düzeltmeden sonra denenmedi.

Diğer:

- Ön kontrol arka plan işi (PR #29) canlıda çalıştı; 2026-12-21'de "Ön değerlendirme yapılıyor" ancak sayfa yenilenince göründü.
  Neden: deploy'dan önce açılmış sekme eski arayüzü çalıştırıyordu (yeni durumu tanımıyordu); bu PR düzeltir. Kodun
  kendisi yerelde 20 sn bekleyen sahte LLM ile denendi, gönderimden 0,1 sn sonra listede durum görünüyor.
- Asistan Cumartesi sorusunda yönerge metnini ("komisyon onayına bağlı") öne çıkarabiliyor; SSS netleştirildi,
  canlıda "Yeniden indeksle" sonrası tekrar bakılmalı.

- agy orkestrası (`AGENTS.md`, `docs/orkestra.md`, `.opencode/agent/analyst.md`) kuruldu; agy 1.6.1 Buğra'nın PC'sinde
  girişli, `gemini-4-neon-high` ile duman testi geçti (41 sn, ~40k token). Analist modeli seçilmedi (NVIDIA NIM isteğe
  bağlı). 2026-12-21: `.claude/settings.json` izinleri daraltıldı (agent-orchestra PR #3); skill artık
  `docs/orkestra.md`'yi CLAUDE.md bağlantısından tanır, `doctor.mjs` FAIL vermez. 2026-12-21 PC'de denendi: `.env`
  okuması global ayarla, komutlar çağrı başına `--settings` ile reddediliyor; agy diğer projelerde komut çalıştırabilir.
- `docs/kurulum.md`'deki commit edilmiş birleştirme çakışması giderildi (5d Sheets, 5e Sohbet asistanı).

- Evren `/embeddings` ve `/rerank` uçlarının biçimi canlıda doğrulanmalı (hata olursa asistan metin aramasına düşer).

- Gerçek defter/form/Excel örnekleri gelince sahte belgeleri onlardan çoğaltmak.
- Hocadan gelecek geçmiş soru-cevapları asistana eklemek.

## Tamam (birleşti)

PR #1 iskelet · #2 VPS kurulumu · #3 .env CRLF temizliği · #4 akademik takvimden başvuru penceresi · #5 takvim yalnız butonla ·
#6 staj bürosuna toplu gönderim · #7 Telegram · #8 staj defteri + sicil fişi arşivi · #9 Google Sheets + evrak
bağlantıları · #10 defter son teslim 31 Ekim, taranmış defter, sicil fişi AI, 7 ek kural ·
#11 RAG sohbet asistanı (göç `009_sohbet_asistani`) · #12 ön kontrol v1.0: hocanın EK-1 denetim kuralları M00–M26 +
E01–E10 (göç `009_belge_denetimi`) · #13 CLAUDE.md, docs/, graphify · #14 asistan testi · #15 agy orkestrası ·
#17 canlı uçtan uca test düzeltmeleri + Playwright duman testi · #18 kalıcı `STORAGE_DIR`, asistan zaman aşımı 180 sn ·
#19 dosyası kaybolan defteri inceleme engeli, seed bitmiş staj dosyalarını onarır · #20 merge sonrası VPS'e otomatik dağıtım · #21 bozuk yapıştırılan SSH anahtarını onarma · #22–#24 deploy seed düzeltmesi, Telegram ve Sheets kurulum talimatları · #25 imzalı EK-1'in öğrenciye dönmesi (göç `010_imzali_ek1`) · #26 Gmail SMTP kurulumu · #27, #28 agy orkestrası izinleri daraltıldı, çağrı başına komut yasağı · #29 ön kontrol arka planda (göç `011_arka_plan_on_kontrol`) · #30 gerçekçi sahte belgeler ve örnek şablon yüklemesi (göç `012_ornek_sablonlar`) · #31 asistan sohbet balonu · #32 deploy sonrası eski sekmenin kendini yenilemesi · #33 tam akış Playwright paketi (`pnpm e2e:akis`) ve backend düzeltmeleri ·
#34 defter/sicil incelemesi arka planda, otomatik yedek, başvuru silme/geri çekme (göç `013_arka_plan_inceleme_ve_silme`) ·
#35 parolalı giriş, yönetici paneli, isteğe bağlı HTTPS (göç `014_giris_ve_yonetici`) ·
#36 aynı anda incelenen defterlerde kopya kontrolü (D13) ·
#37 yeni tasarım (responsive arayüz, 3D açılış sayfası), tasarım skill'leri, Tailscale Funnel düzeni, Sheets aktarımı süzgeçten
bağımsız, canlı denemede bulunan üç inceleme kusuru (E07, E09, D07/D13) ·
#38 sol üstte ve sekme simgesinde üniversitenin logosu ·
#39 site rehberi, koyu tema, telefonda açılış takviminin yazıya binmesi ·
#40 asistan arayüzü yeni tasarımda, "Girişe dön" en üste çıkar, sekme başlığı "Baun Ceng Staj" ·
#41 öğrencinin kendi kaydı, akademisyen daveti, "Parolamı unuttum" (göç `015_ogrenci_kaydi`; VPS `.env`'inde `PUBLIC_URL` dolu olmalı,
kayıt e-postası gerçek `@baun.edu.tr` kutusuna ulaştı, spam'e düşmedi, 2026-12-27) ·
#42 güvenlik sıkılaştırması: dosya okuma sınırları, öğrenci kotaları, EK-3 ile form karşılaştırması, giriş sınırı, nodemailer 10,
API kök olmayan kullanıcıda, CSP (canlıda sahte bir belge ve test e-postası denenmeli) ·
#43 öğrenci okul e-postası dışındaki adreslerle de kaydolur (göç `016_her_epostayla_kayit`) ·
#44 kendi alan adında HTTPS düzeni, ortak Caddy ve Oracle'a taşıma adımları.
