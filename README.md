# BAÜ Staj — Bilgisayar Mühendisliği staj yönetim sistemi

Balıkesir Üniversitesi Bilgisayar Mühendisliği öğrencilerinin zorunlu staj sürecini uçtan uca yürüten web uygulaması
(İleri İnternet Programlama dersi projesi). Öğrenci başvurusunu ve evrakını yükler, sistem evrakı 24+ maddelik kontrol
listesine göre yapay zekâ destekli ön kontrolden geçirir, Staj Komisyonu son kararı verir.

> **Önemli ilke:** Yapay zekâ başvuruyu **kabul etmez**. Yalnızca hata bulursa gerekçesiyle geri çevirir. Öğrenci
> bulgulara katılmıyorsa gerekçe yazıp başvuruyu yine de komisyona gönderebilir. Son onay her zaman komisyonundur.

## Durum

| Modül | Durum |
| --- | --- |
| Başvuru formu (Google Form alanları), KVKK açık rızası | ✅ |
| Evrak yükleme: EK-1 / EK-1A, EK-2, EK-3 (xlsx), transkript | ✅ |
| Ön kontrol: kural motoru + LLM ile belge inceleme, ısrar akışı | ✅ |
| Ön kontrol arka planda: öğrenci beklemez, "Ön değerlendirme yapılıyor" durumu, bitince sistem içi + Telegram bildirimi | ✅ |
| Komisyon: liste, onay / düzeltme / ret, sistem içi bildirim | ✅ |
| İş günü hesabı (Pazar ve resmi tatiller sayılmaz, Cumartesi isteğe bağlı) | ✅ |
| Evrak sayfası | ✅ (şablon listesi, bölüm sayfasına bağlantı) |
| Akademik takvimin oidb.balikesir.edu.tr'den çekilmesi ve başvuru penceresinin türetilmesi | ✅ (komisyon butonla çeker) |
| Staj bürosuna toplu gönderim: tek EK-3 Excel listesi + onaylı EK-1/EK-1A ekleri (SMTP; yoksa .eml) | ✅ |
| İmzalı EK-1'in öğrenciye dönmesi: staj bürosu/komisyon yükler, öğrenci başvuru sayfasından indirir, bildirim + e-posta eki | ✅ |
| Staj defteri PDF + AI özet ve tarih/gün denetimi, komisyonun kabul ettiği gün, sicil fişi arşivi, arşiv CSV | ✅ |
| Sahte örnek belgeler (EK-1/1A, staj defteri, sicil fişi; dijital ve taranmış) ve komisyonun yüklediği belgeden kişisel bilgisi ayıklanmış örnek şablon üretimi | ✅ |
| Defter ve sicil fişi incelemesi arka planda; yükleyen beklemez, sonuç sayfada ve bildirimle gelir | ✅ |
| Başvuruyu silme (taslak), geri çekme (komisyona ulaşmışsa) ve komisyonun gerekçeyle kalıcı silmesi | ✅ |
| Her gece otomatik yedek (veritabanı + dosyalar) ve geri yükleme | ✅ |
| Google Sheets'e aktarma | ✅ (servis hesabı yoksa deneme kaydı) |
| RAG sohbet asistanı (her sayfada sağ alttaki sohbet balonu; sayfa değişince sohbet kalır): yönerge, bölüm kuralları, evrak, SSS ve kontrol listesi üzerinde pgvector + metin araması; tarih soruları iş günü/tatil ve onaylı takvimle hesaplanır; komisyon SSS ekler, cevapsız soruları görür | ✅ (anahtar yoksa yerel mod) |
| Telegram bildirimi: hesap bağlama (/start KOD), AI ret gerekçesi, komisyon kararı, staj bürosuna iletim | ✅ (anahtar yoksa deneme kaydı) |
| Öğrencinin okul ya da kendi e-postasıyla kaydı, akademisyene e-postayla davet, "Parolamı unuttum" | ✅ (`PUBLIC_URL` ve SMTP ister) |
| E-posta ve parolayla giriş: tek kullanımlık parola bağlantısı, deneme sınırı, sunucuda biten oturumlar | ✅ |
| Telefon, tablet ve bilgisayara uyan arayüz; 3D iş günü takvimli, kaydırdıkça canlanan açılış sayfası | ✅ |
| Açık ve koyu tema (cihaza göre ya da elle seçilir) | ✅ |
| Role göre adım adım site rehberi (ilk girişte önerilir, menüden yeniden açılır) | ✅ |
| Yönetici paneli (tek yönetici): sistem özeti, hesap açma/kapatma, son işlemler; komisyonun bütün sayfaları da açık | ✅ |

## Teknoloji

Dil tercihi henüz kesinleşmedi; iskelet **TypeScript** ile kuruldu (tek dil, frontend ile ortak tipler).

- **API:** Node.js 22, Fastify 5, `postgres` (porsager) + düz SQL göçleri, Zod doğrulama
- **Web:** React 19 + Vite + React Router; açılış sayfasında three.js ve GSAP
- **Paylaşılan paket** (`packages/shared`): iş günü hesabı, resmi tatiller, TCKN / VKN / IBAN doğrulama, form şeması
- **Veritabanı:** PostgreSQL 16 + pgvector (sohbet asistanı; yoksa vektör benzerliği uygulamada hesaplanır)
- **Dağıtım:** Docker Compose + Caddy (otomatik HTTPS), Oracle Cloud (ARM), `https://staj.bugrayildirim.tr`

```
apps/api        Fastify API, kural motoru, LLM katmanı, göçler
apps/web        React arayüzü
packages/shared Ortak tipler ve takvim / doğrulama fonksiyonları
config/         kontrol-listesi.yaml (ön kontrol maddeleri, koddan bağımsız)
infra/          Caddyfile
```

## Yerelde çalıştırma

Gereksinimler: Node 22+, pnpm 10, PostgreSQL 16, `pdftoppm` (poppler-utils).

```bash
cp .env.example .env
createdb staj                     # ya da: docker compose up -d db
pnpm install
pnpm db:seed                      # şema + sahte test verisi
pnpm dev                          # API :3000, web :5173
```

<http://localhost:5173> adresinde test kullanıcılarından birini seçerek girin (öğrenci, komisyon, danışman, staj bürosu). Bu parolasız seçim yalnız
`AUTH_MODE=mock` ile, geliştirmede vardır; sunucuda e-posta ve parola gerekir. Yönetici hesabı:
`pnpm --filter @baun-staj/api yonetici --eposta ad@ornek.com --ad "Ad Soyad"`.
Tüm kişiler ve numaralar sahtedir.

Testler gerçek bir PostgreSQL veritabanı kullanır (`TEST_DATABASE_URL`, varsayılan `postgres://staj:staj@localhost:5432/staj_test`):

```bash
pnpm test
pnpm typecheck
```

Uçtan uca duman testi (Playwright; her rolle sayfaları gezer, veri yazmaz). Uygulama çalışırken:

```bash
pnpm e2e                                         # yerel pnpm dev
BASE_URL=https://staj.bugrayildirim.tr pnpm e2e    # canlı
pnpm e2e:akis                                    # tam akış: kendi sunucusu ve staj_e2e veritabanıyla, veri yazar
```

## VPS'e kurulum

Adım adım rehber: [docs/kurulum.md](docs/kurulum.md) (Docker, `.env`, Evren anahtarı, HTTPS).

## Yapay zekâ: Evren LLM API

Evren LLM API OpenAI uyumludur (`https://evren-llmapi.ssyz.org.tr/v1`, `Authorization: Bearer evren_llm_...`).
Uygulama sağlayıcıyı `LlmProvider` arayüzünün arkasında tutar (`apps/api/src/llm/`); başka bir OpenAI uyumlu servise
geçmek için yalnızca `LLM_BASE_URL` ve model adları değişir. `LLM_PROVIDER=mock` ile anahtar olmadan çalışır.

### Model seçimi

| Görev | Model | Neden |
| --- | --- | --- |
| Belge ön kontrolü (EK-1/EK-1A/EK-2 sayfa görüntüsü) | **`gemma-4-31b`** | Görsel girdi alan 31B **yoğun** (dense) model: tüm parametreler her istekte çalıştığı için Türkçe talimat izleme ve form alanı okuma, 3B aktif parametreli MoE'den daha tutarlı. Evren'de "hızlı sohbet ve belge okuma" için konumlanmış, el yazısı çözümleme yapabiliyor, düşük gecikmeli ve ucuz (girdi 0,378 / çıktı 1,285 CR / 1M token). İstek başına 8 görsel sınırı yeterli (biz en fazla 2 sayfa gönderiyoruz). |
| Yedek görsel model | `qwen3-vl-30b` | Belge ve çoklu görsel anlamada uzman; gemma kalitesi yetmezse `LLM_VISION_MODEL` ile geçilir. |
| Sohbet asistanı (RAG) | `gemma-4-31b` | Türkçe, 256K bağlam, ucuz. Zor sorular için `glm-5.3` (amiral, ~14× pahalı) değerlendirilebilir. |
| RAG gömme | `qwen3-embedding-8b` | Türkçe gömme ölçütü TR-TEB'de birinci. |
| RAG yeniden sıralama | `qwen3-reranker-8b` | Aynı ailede sıralayıcı. |
| Staj defteri özeti | `gemma-4-31b` (`LLM_TEXT_MODEL`) | Defter metni (pdftotext) 256K bağlama sığar; taranmış defterde ilk 6 sayfa görüntüsü aynı modele (`LLM_VISION_MODEL`) gider. |
| Taranmış belge metni (gerekirse) | `dots-ocr` | `/v1/ocr` ucu; taranmış defterlerde 6 sayfadan fazlası gerekirse sonraki adım. |

Bilgiler Evren'in "Modeller ve API" sayfasından alındı (Aralık 2026). Hafta içi 09:00–18:00 fiyatlar ×2 uygulanıyor.

### API anahtarını ekleme

1. Evren panelinde **API Anahtarları** sayfasından bir anahtar oluşturun (`evren_llm_...`).
2. Anahtarla bir kez kullanım şartlarını onaylayın (yapılmazsa `403 terms_not_accepted` döner). En kolayı Evren'in
   **Test Alanı**'ndaki anahtar kutusu; ya da `GET /v1/terms/status` → `POST /v1/terms/accept {"version": N}`.
3. Sunucudaki `.env` dosyasına yazın (git'e girmez):
   ```
   LLM_PROVIDER=openai
   LLM_API_KEY=evren_llm_...
   ```
4. API'yi yeniden başlatın: `docker compose up -d api`.

Anahtarı sohbete, koda ya da issue'lara yapıştırmayın.

## Ön kontrol nasıl çalışır

Kontrol listesi `config/kontrol-listesi.yaml` dosyasındadır (sürüm 1.0). Ana kaynak, staj komisyonunun
**EK-1 Denetim Kuralları**dır (KDYS.FR.0296, sürüm 1): `M00`–`M26` maddeleri belgedeki numaralarla aynıdır
(23 iptal edildi, 24 maddesi 0 ile birleştirildi). `E01`–`E10` bölüm ek kontrolleridir (evrak seti, hesap/form/EK-1
eşleşmesi, başvuru penceresi, Pazartesi başlangıcı, Staj-I/II tekrarı, dönem içi staj, EK-2/EK-3, kaşedeki kurum adı,
yetkili ile aynı soyad uyarısı, komisyon onay alanı).

Her maddenin `yontem` alanı denetim kurallarındaki değerlendirme yöntemidir:

| Yöntem | Ne olur |
| --- | --- |
| `kural` | Görsel dil modeli EK-1'deki değeri **yazıldığı gibi** okur, karar `rules.ts` içinde kodla verilir (öğrenci no, TCKN, telefon/e-posta biçimi, E/H alanları, tarih biçimi, kaşe istisnası, madde 21 teslim süresi, madde 26 iş günü ve akademik takvim). |
| `model` | Model belgeye bakıp karar verir (belge türü, çalışan/mühendis sayısı, başlık kutusu). |
| `model_pdf` | Model kararına ek olarak PDF'in iç yapısı incelenir (`lib/pdf-inspect.ts`): taranmamış PDF'te ıslak imza/kaşe olamaz; taranmış sayfanın üzerine ayrıca eklenmiş resim ve başka başvuruda birebir tekrar eden resim komisyona işaretlenir. |

1. PDF ise önce iç yapısı incelenir; ayrı eklenmiş resimlerin özetleri `document_image_hashes` tablosuna yazılır.
2. Her belge **tek model isteğiyle** gider: model EK-1 alanlarını okur (`EK1_FIELDS`) ve modelle karar verilen
   maddelere karar verir; isteme ortak tanımlar ve PDF bulguları eklenir. Model emin değilse "kontrol edilemedi" der.
   Model kullanılamıyorsa (`LLM_PROVIDER=mock`) kural maddeleri başvuru formundaki değerlere bakar ve bunu bulguda yazar.
3. "Engelleyici" önemde bir hata varsa başvuru gerekçesiyle geri çevrilir. Öğrenci düzeltir ya da en az 20 karakterlik
   gerekçeyle komisyona gönderir; komisyon ekranında "Israr" etiketiyle görünür.

### Uygulanan kurallar ve varsayımlar

- Staj Pazartesi başlar; Pazartesi resmi tatilse haftanın ilk iş günü kabul edilir.
- Bir staj 20 iş günüdür (en az 10). Pazar ve resmi tatiller hiç sayılmaz (ör. 15 Temmuz). **Arife için yarım gün
  kuralı yoktur**: arife günleri normal iş günü sayılır. Cumartesi yalnızca işyeri çalışıyorsa sayılır.
- Resmi tatiller 2026–2027 için `packages/shared/src/holidays.ts` içinde, veritabanında `holidays` tablosunda.
- T04: ara sınav ve final çakışması engelleyici; bütünleme, tek ders ve yaz okulu çakışması **uyarı** (yalnızca o
  sınavlara giren / yaz okuluna katılan öğrenciyi bağlar, sistem bunu henüz bilemiyor).
- Başvuru penceresi (T03) akademik takvimden türetilir (aşağıya bakın). Komisyon o yılın takvimini onaylamadıysa
  madde "kontrol edilemedi" olur.

## Staj defteri ve sicil fişi

Komisyonun onayladığı stajda, **staj bitiş tarihinden itibaren** başvuru sayfasında "Staj defteri" kartı açılır.

1. **Öğrenci** defteri tek PDF olarak yükler (`LOGBOOK_MAX_MB`, varsayılan 30). Taranmış ya da telefonla çekilmiş
   (CamScanner vb.) PDF olabilir. Komisyon karar verene kadar ya da düzeltme isterse yeniden yükleyebilir.
2. **Son teslim:** staj bitişinden sonraki ilk **31 Ekim** (Buğra kararı). Sonrasında o dönem için ilk yükleme kabul
   edilmez; komisyonun istediği düzeltme yüklenebilir. Gün/ay komisyonca **Defterler → Son teslim ve kurallar**'dan
   değiştirilir (`settings.defter_son_teslim`). Mazereti olan öğrenciye komisyon başvuru sayfasından süre uzatır.
3. **Taranmış defter:** metin katmanı yoksa sayfalar (en fazla 45) JPEG'e çevrilip 6'şar sayfa `gemma-4-31b`'ye okutulur;
   tarih denetimi bu okuma üzerinden yapılır (D11 bilgi notu). Okumada `[imza]`/`[kaşe]` işareti olmayan günlük kayıt
   sayfaları D12 uyarısı olur.
4. **Kural denetimi** (`packages/shared/src/logbook.ts`): D03 kaydı olmayan iş günü, D04 staj dışı tarih, D05 Pazar /
   resmi tatil / seçilmeyen gün, D06 gün sayısı eksik, D07 kopya kayıtlar, D12 sayfada imza/kaşe yok, D13 aynı işyerinde
   staj yapan başka öğrencinin defteriyle aynı kayıtlar (≥3 gün; bağlantı yalnız komisyona görünür). Bilgi: D01, D08–D11.
5. **AI özeti**: özet, yapılan işler, teknolojiler, dikkat edilecek noktalar. AI **kabul/ret ya da gün önermez**.
6. **Komisyon** kabul edilen iş gününü girer (eksikse gerekçe zorunlu), düzeltme ister ya da reddeder.
7. **Sicil fişi:** işyeri doldurup kapalı zarfla öğrenciye verir; **öğrenci zarfı komisyona teslim eder**, komisyon açar,
   "zarf kapalı ve mühürlü" kutusunu işaretler ve tarayıp yükler. AI fişi okur (öğrenci, işyeri, tarihler, devam günü,
   devamsızlık, genel sonuç, imza, kaşe) ve başvuruyla karşılaştırır: E01 ad/numara, E02 okunamadı, E03 imza/kaşe yok,
   E04 devam günü eksik, E05 olumsuz sonuç, E06 devamsızlık (öncelikli), E07 işyeri, E08 tarihler, E09 defter ile fişin
   gün sayısı farklı, E10 zarf mühürsüz. Sorun varsa komisyona bildirim gider. Öğrenci fişi göremez.
   E06–E08 komisyonun kapatabileceği ek kurallardır (varsayılan açık).
8. **Arşiv** (komisyon, staj bürosu, danışman): yıl / durum / arama filtreli liste ve Excel için CSV.

Örnek veri (`pnpm db:seed`) 2026 yazında bitmiş iki sahte staj ekler: Mehmet Kaya (eksiksiz defter, sicil fişi ulaşmış)
ve Can Öztürk (son 3 gün yazılmamış, 15 Temmuz tatiline kayıt, iki gün kopya; sicil fişinde kaşe yok, devam 16 gün).
Buğra'nın göndereceği gerçek defter/form örnekleri gelince sahte belgeler onlardan çoğaltılacak.

## Telegram bildirimleri

Her bildirim önce sistem içinde (Bildirimler sayfası) kaydedilir; kullanıcı Telegram'ını bağladıysa aynı kayıt
bota da iletilir. E-posta yalnızca staj bürosuna, öğrenciye imzalı EK-1 eki ve hesap işleri (kayıt, davet, parola) için gider.

- **Bağlama:** Bildirimler → *Telegram'ı bağla* 15 dakika geçerli 8 haneli bir kod üretir. `t.me/<bot>?start=KOD`
  bağlantısına dokunmak ya da bota `/start KOD` yazmak hesabı bağlar. Kart birkaç saniyede bir yoklayıp kendiliğinden güncellenir.
- **Bot komutları:** `/durum` (öğrenci: son başvurular; komisyon: bekleyen sayıları), `/ayril` (bağlantıyı kaldır).
- **Gönderilen olaylar:** ön kontrolün tamamlanamaması (zaman aşımı/hata), ön kontrolde geri çevrilme (engelleyici bulgular gerekçeleriyle), ön kontrolden geçip komisyona
  gitme, komisyon onayı / düzeltme / ret (komisyon notuyla), staj bürosuna iletim, imzalı EK-1'in yüklenmesi; komisyona yeni / ısrar edilen başvuru,
  staj bürosuna yeni liste.
- **İletim:** `notifications.telegram_status` bir kuyruk gibi çalışır (`bekliyor` → `gonderildi`). Geçici hatada
  30 sn, 1, 2, 4 dk arayla 5 kez denenir; kullanıcı botu engellediyse bağlantı kaldırılır. Bot mesajları webhook yerine
  long polling ile alınır (alan adı/HTTPS gerekmez).
- **Anahtar yoksa:** mesajlar `STORAGE_DIR/telegram-outbox.jsonl` dosyasına yazılır, bağlama arayüzdeki
  *Bağlanmayı benzet* düğmesiyle denenir. Kurulum: [docs/kurulum.md](docs/kurulum.md#5c-telegram-botu-isteğe-bağlı).

## Akademik takvim ve başvuru pencereleri

Başvuru tarihleri sabit bir kurala bağlı değildir. Sistem önceki yılın akademik takvimini, bölümün o yıl gerçekte
uyguladığı başvuru tarihleriyle eşleştirip kuralı bulur ve aynı kuralı bu yılın takvimine uygular.

1. **Takvimi çekme** (`apps/api/src/calendar/`): komisyon Takvim ekranında "Takvimi şimdi çek"e bastığında sunucu
   [ÖİDB akademik takvim sayfasını](https://oidb.balikesir.edu.tr/akademik-takvim) açar, **yalnızca içinde bulunulan
   eğitim-öğretim yılının** PDF'ini indirir, `pdftotext` ile metne çevirir ve tarihleri LLM ile JSON olarak çıkarır
   (Mühendislik Fakültesi'nin geçtiği tablo; yoksa "Tüm Akademik Birimler"). Otomatik/zamanlanmış çekim yoktur.
   Çıktı şemadan ve tutarlılık kontrolünden geçmezse kaydedilmez. Aynı PDF ikinci kez işlenmez. Sayfa açılamazsa
   son sürüm kullanılır, komisyona bildirim düşer. Komisyon PDF'i elle de yükleyebilir ya da tarihleri elle girebilir.
   Geçmiş yılların takvimi (kuralın öğrenildiği veri) AI ile yeniden okunmaz ve onay beklemez; 2025-2026 takvimi
   doğrulanmış tarihlerle `003_gecmis_yil_takvimi.sql` göçünden gelir.
2. **Kuralı öğrenme** (`packages/shared/src/academic-calendar.ts`): `calendar_observations` tablosunda bölümün geçmiş
   yıllardaki gerçek başvuru tarihleri durur (ör. 2026 yazı: 1 Haziran–15 Temmuz). Sistem takvimdeki her tarihi
   (bahar finali başı/sonu, bütünleme başı/sonu…) birkaç parametresiz dönüşümle (aynı gün, ertesi gün, ayın 1'i,
   sonraki Pazartesi…) deneyip tüm gözlemleri birebir üreten kuralları bulur. 2025-2026 takviminden çıkan kural:
   - açılış: bahar yarıyıl sonu sınavlarının başladığı ayın 1'i,
   - kapanış: bahar bütünleme sınavlarının bittiği günün ertesi.
   Gözlem yoksa ya da hiçbir aday tutmazsa bu kural varsayılan olarak kullanılır ve komisyon uyarılır. Geçen yıla
   aynı derecede uyan başka bir yorum bu yıl farklı tarih veriyorsa o da komisyona gösterilir.
3. **Pencereler**: yaz stajı başvurusu (yukarıdaki kural), staj en erken bütünleme sonrasındaki ilk Pazartesi,
   en geç bir sonraki güz başlamadan önceki son iş günü (sonraki takvim yoksa tahmini). Dönem içi staj yarıyıl
   içinde kalmalı ve başvuru stajın başlayacağı aydan önceki ayın 10'una kadar yapılmalı; sınav haftaları yasaktır.
   2026-2027 için sonuç: başvuru **1 Haziran–3 Temmuz 2027**, staj en erken **5 Temmuz 2027**.
4. **Komisyon onayı** (`/takvim` ekranı): bu yılın ve sonraki yılların türetilen pencereleri onaylanana kadar öğrenci kontrollerinde kullanılmaz.
   Komisyon okunan tarihleri ve pencereleri düzeltebilir; elle düzeltilen pencere yeniden hesaplamada korunur.
   Takvim değişirse onay düşer ve komisyona bildirim gider.

Seed, 2025-2026 (onaylı) ve 2026-2027 (onay bekliyor) takvimlerini PDF'lerden çıkarılmış gerçek tarihlerle yükler.

## Roller

| Rol | Yetki |
| --- | --- |
| Öğrenci | Başvuru oluşturma, evrak yükleme, ön kontrol, ısrar, silme / geri çekme, bildirimler |
| Staj Komisyonu (yönetici) | Tüm başvurular, onay / düzeltme / ret, kalıcı silme, staj bürosuna toplu gönderim, ayarlar |
| Danışman | Başvuruları görüntüleme (not girişi sonraki adımda) |
| Staj Bürosu | Başvuruları ve gelen toplu gönderimleri görüntüleme, EK-3 listesini indirme, imzalı EK-1 yükleme |

## Geliştirme notları

İş kuralları, mimari kararlar, PR akışı ve güncel durum [docs/](docs/) altında; Claude Code oturumları için
kısa özet [CLAUDE.md](CLAUDE.md)'de. Kod grafiği [graphify](https://github.com/Graphify-Labs/graphify) ile üretilir
(`graphify update .`; CI her PR'da `graphify` artifact'i olarak yükler).

## Lisans

GPL-3.0 — bkz. [LICENSE](LICENSE).
