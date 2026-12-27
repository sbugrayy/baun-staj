# İş kuralları ve kararlar

Bu belge iş kurallarının tek kaynağıdır. Kod, kontrol listesi (`config/kontrol-listesi.yaml`) ve README bu kurallara
uyar; çelişki görürsen burayı esas al ve çelişkiyi aynı PR'da düzelt. Kararın sahibi ve tarihi parantez içinde.

## Kapsam

- Başvuru: bölümün Google Formu alanları (ad soyad, doğum tarihi, TC/yabancı kimlik no, öğrenci no, cep tel,
  e-posta, Cumartesi dahil mi, başlangıç, bitiş, gün sayısı) + evrak: EK-1/EK-1A (zorunlu), EK-2 (yalnız ücretli
  stajda), EK-3 xlsx (zorunlu, A–U sütunları), OBS transkripti (e-imzalı ya da ıslak imzalı, dönem içi staj için).
- AI ön kontrol → komisyon kararı → staj bürosuna toplu e-posta → staj defteri + AI özet → sicil fişi → arşiv →
  Google Sheets aktarımı → RAG sohbet asistanı → evrak sayfası (ceng.balikesir.edu.tr/staj).
- Giriş: e-posta ve parola. Okul hesabıyla girişten vazgeçildi (Buğra, 2026-12-24). Yönetici
  kimsenin parolasını görmez.
- Hesap açma (Buğra, 2026-12-27; önceden her hesabı yönetici açıp bağlantıyı elden iletiyordu):
  - **Öğrenci kendisi kaydolur**, yönetici onayı yoktur. Okul e-postasını (`numara@baun.edu.tr`)
    ya da kendi e-postasını (ör. Gmail) yazar (ikincisi Buğra'nın isteği, 2026-12-27); adrese tek kullanımlık bağlantı (24 saat)
    gider. Adını ve parolasını bağlantıyı açınca girer; hesap o anda oluşur.
    Okul adresinde numara adresten alınır, yani doğrulanmıştır. Başka adreste numarayı öğrenci yazar ve **doğrulanmaz**; aynı
    numarayla ikinci hesap açılamaz. Biri başkasının numarasını almışsa yönetici o hesabı düzenler.
    Numara, başvuru formundaki denetimle aynı kurala uymalıdır (YYYY13709NNN). Başka bölüm kodu eklenmez (Buğra, 2026-12-27).
    `@balikesir.edu.tr` (personel) adresiyle öğrenci kaydı açılmaz, çünkü hesabın rolü sonradan değişmez.
  - **Akademisyen ve staj bürosu davetle girer:** yönetici ad, e-posta ve rolü yazar, davet e-postası (72 saat) kendiliğinden
    gider. Rol kayıt formundan seçilemez, çünkü komisyon rolü öğrenci belgelerini açar.
  - **"Parolamı unuttum"** herkese açıktır (yönetici dahil); bağlantı 1 saat geçerlidir.
  - Paneldeki **Parola bağlantısı** yedek yoldur: e-posta ulaşmazsa yönetici elden iletir.
- Yönetici: sistemde tek kişidir (Buğra, 2026-12-24). Komisyonun gördüğü ve yaptığı her şey ona açıktır, komisyon
  bildirimlerini de alır; işlemleri kendi adıyla kaydedilir. **Yönetim** panelini komisyon üyeleri dahil başka kimse açamaz.
- **Kapsam dışı:** firma doğrulama, e-Devlet doğrulaması.
- Roller: öğrenci, Staj Komisyonu, danışman (görüntüleme), staj bürosu (gelen listeleri görür/indirir).
- Sahte veriyi Claude üretir. Buğra gerçek defter/form/Excel örnekleri gönderecek; gelince sahte belgeler onlardan
  çoğaltılır (henüz gelmedi).

## Yapay zekânın yetkisi

- AI başvuruyu **kabul etmez**; engelleyici bulgu varsa gerekçesiyle geri çevirir. Öğrenci düzeltir ya da en az
  20 karakterlik gerekçeyle "ısrar" edip komisyona gönderir (komisyonda "Israr" etiketi). Son onay komisyonun.
- Model emin değilse madde "kontrol edilemedi" olur; komisyona not düşer, başvuruyu durdurmaz.
- Kodla kesin doğrulanabilen her şey (biçim, tarih, iş günü, eşleşme) **kodla** karar verilir; model yalnız belgeyi
  okur. Tarih hesabı hiçbir yerde (asistan dahil) LLM'e bırakılmaz.

## İş günü ve tarih

- Pazar ve resmi tatil hiç sayılmaz (ör. 15 Temmuz). **Arife yarım gün kuralı yok**: arife tam iş günü (Buğra, 2026-12-15).
- Cumartesi yalnız işyeri çalışıyorsa ("Cumartesi dahil" = E) sayılır.
- Bir staj **tam 20 iş günü** (hocanın madde 26'sı). Bahar bütünlemesinden sonra başlar, güz başlamadan biter.
- Staj Pazartesi başlar; Pazartesi resmi tatilse haftanın ilk iş günü. Ek kontrollerde Pazartesi kuralı **uyarı**dır.
- Resmi tatiller `packages/shared/src/holidays.ts` ve `holidays` tablosunda.
- Sınav çakışması: ara sınav/final engelleyici; bütünleme, tek ders, yaz okulu uyarı.

## Akademik takvim ve başvuru penceresi

- Pencere sabit kural değildir: sistem önceki yılın akademik takvimini bölümün o yıl gerçekte uyguladığı başvuru
  tarihleriyle (`calendar_observations`) eşleştirip kuralı çıkarır, bu yıla uygular (hoca da böyle istedi).
- 2025-26 ↔ 2026 duyurusundan çıkan kural: başvuru bahar finallerinin başladığı ayın 1'i açılır, bahar bütünleme
  bitişinin ertesi günü kapanır; staj en erken bütünleme sonrası ilk Pazartesi; güz başlamadan biter.
  2026-27 sonucu: başvuru 1 Haziran–3 Temmuz 2027, staj en erken 5 Temmuz 2027.
- **Çekim yalnız butonla** ("Takvimi şimdi çek"); otomatik/günlük çekim yok (Buğra, 2026-12-17).
- **AI yalnız içinde bulunulan eğitim yılı** (Eylül'de başlar) için çalışır; geçmiş yıllar onay beklemez, 2025-26
  verisi `003_gecmis_yil_takvimi.sql` göçünden gelir (Buğra, 2026-12-17).
- Türetilen pencere komisyon `/takvim`'de onaylayana kadar öğrenci kontrolünde kullanılmaz; komisyon düzeltmesi
  (`overridden`) yeniden hesaplamada korunur.
- PDF adresleri: 2026-27 `baunwebapi.balikesir.edu.tr/uploads/1787731251412.pdf`, 2025-26 `.../1756475840822.pdf`.
  2026-27'de Mühendislik EK-2 tablosunda; 2025-26'da yalnız "Tüm Akademik Birimler".

## Başvuru ön kontrolü

- **Arka planda çalışır** (Buğra, 2026-12-21: "öğrenci ön kontrol ekranında çok bekliyor"). "Ön kontrole gönder"
  başvuruyu `on_kontrolde` ("Ön değerlendirme yapılıyor") yapar ve öğrenciyi hemen Başvurularım'a yönlendirir; sayfadan
  ayrılıp dönünce durum aynı görünür, bu sırada belge ve bilgi değiştirilemez. Bitince öğrenciye sistem içi + Telegram
  bildirimi gider (geçti → komisyona da; geri çevrildi → engelleyici bulgularla). Tek bir belgenin LLM hatası işi
  düşürmez, madde "kontrol edilemedi" olur. İş toplamda `CHECK_JOB_TIMEOUT_MS`'i (30 dk) aşar ya da beklenmeyen bir
  hata olursa başvuru `on_kontrol_hatasi` ("Ön kontrol tamamlanamadı") olur, öğrenci bildirim alır ve yeniden
  gönderebilir. Sunucu iş sürerken yeniden başlarsa iş yeniden alınır (en çok 3 deneme).
- Şablon kodları: EK-1 KDYS.FR.0296, EK-1A KDYS.FR.0297, EK-2 KDYS.FR.0298 (ilk yayın 19.03.2025, rev 00).
- **Hocanın EK-1 Denetim Kuralları** (KDYS.FR.0296, sürüm 1, 17.10.2026): maddeler 0–22, 25, 26 (23 iptal, 24 → 0).
  Yöntem: `kural` / `model` / `model_pdf`. Kontrol listesinde `M00`–`M26` olarak, belgedeki numaralarla.
  - Madde 21: EK-1 yükleme tarihi staj başlangıcından en az 20 gün önce; onay tarihi yüklemeden sonra olamaz.
    Bölüm sayfası "15 gün önce" der; sistem (asistan dahil) hocanın 20 gününü kullanır, bilgi tabanında ikisi de yazılı.
  - Madde 19/20/22: taranmamış (bilgisayarda üretilmiş) PDF'te ıslak imza/kaşe olamaz → hata; üstüne yapıştırılmış
    ya da başka başvuruda tekrar eden resim → "kontrol edilemedi" + komisyona kanıt.
  - Madde 26: tam 20 iş günü, bütünleme sonrası başla, güz öncesi bit (2026: 15.07–13.09).
- **Bölüm ek kontrolleri `E01`–`E10`** (Buğra "hepsini ekle", 2026-12-17): evrak seti, hesap/form/EK-1 eşleşmesi,
  başvuru penceresi, Pazartesi (uyarı), Staj-I/II tekrarı, dönem içi staj, EK-2/EK-3, kaşedeki kurum adı (uyarı),
  yetkili ile öğrenci aynı soyad (uyarı), komisyon onay alanı boş.
- Bu v1.0 liste PR #12 ile geldi; eski v0.2 maddeleri (G/O/I/T/S/U/X/F) bunlara toplandı, O02 yaş, I03 faaliyet
  alanı, I04 yurt dışı adres çıkarıldı.
- Kontrol listesinin makine-okunur ana kopyası proje dosyalarında (`kontrol-listesi/basvuru-kontrol-listesi.yaml`,
  JSON ondan üretilir); repodaki `config/kontrol-listesi.yaml` onun kopyasıdır, biri değişirse diğeri de güncellenir.

- Bir başvuruya aynı anda iki komisyon üyesi karar verirse yalnız ilki geçerlidir, ikincisi 409 alır.
- Bitişi başlangıcından önce ya da bir yıldan uzun olan başvuru kaydedilmez.
- **Kotalar** (Buğra onayı, 2026-12-27; sayılar Claude'un seçimi, değiştirilebilir): öğrencinin komisyona ulaşmamış en çok 5
  başvurusu olur; 24 saatte en çok 10 ön kontrol gönderimi ve 10 defter yüklemesi yapar (`STUDENT_DAILY_CHECKS`).
- **EK-3 ile form** (2026-12-27): E07, öğrencinin EK-3 satırındaki TC, öğrenci no, tarih ve gün sayısını formla kodla karşılaştırır,
  tutmuyorsa geri çevirir. Boş ya da biçimi tanınmayan hücre farklı sayılmaz.

## Başvuruyu silme ve geri çekme

(Buğra "eksiksiz bitir", 2026-12-24; ayrıntılar Claude'un seçimi, değiştirilebilir.)

- Öğrenci, **komisyona hiç ulaşmamış** başvurusunu (taslak, ön kontrolde, ön kontrolde geri çevrilmiş) belgeleriyle kalıcı siler.
- Komisyona ulaşmış başvuru silinmez, **geri çekilir** (`geri_cekildi`, neden isteğe bağlı): kayıt kalır, komisyona bildirim
  gider, karar verilemez, staj bürosuna gönderilemez. Geri alınamaz, öğrenci yeni başvuru açar. Staj bürosuna iletilmiş,
  defteri/sicil fişi yüklenmiş ya da reddedilmiş başvuru geri çekilemez; öğrenci komisyonla görüşür.
- **Komisyon** her başvuruyu neden yazıp öğrenci numarasını girerek kalıcı siler: belgeler, defter, sicil fişi, geçmiş ve
  ilgili bildirimler gider; öğrenciye nedeniyle bildirim gider. `deletion_log`'da yalnız kim, ne zaman, neden, hangi
  öğrenci ve başlangıç tarihi kalır.
- Silinen başvuru staj bürosuna başka öğrencilerle aynı listede gönderildiyse o liste (Excel) resmî kayıt olarak saklanır; tek
  başınaysa o da silinir. Gönderilememiş toplu listedeki başvuru silinmeden önce gönderim yeniden denenir.
- Silinen kişisel veri yedeklerden yaklaşık 4 hafta içinde düşer. Google Sheets'teki satır bir sonraki aktarımda kalkar.
- Komisyonun sildiği örnek (seed) başvuru sonraki dağıtımlarda geri gelmez.

## Staj defteri

- Komisyonun onayladığı stajda staj bitişinden itibaren açılır; tek PDF (taranmış/CamScanner olabilir, AI okur).
- **Son teslim:** staj bitişinden sonraki ilk **31 Ekim** (`settings.defter_son_teslim`, komisyon değiştirebilir);
  sonra o dönem ilk yükleme reddedilir, komisyonun istediği düzeltme yüklenebilir. Mazerette komisyon öğrenci bazlı
  süre uzatır (Buğra, 2026-12-17).
- **İnceleme arka plandadır** (2026-12-24): yükleyen beklemez, sayfadan ayrılabilir; bitince öğrenciye ve komisyona bildirim
  gider. Tamamlanamazsa (30 dk sınırı, beklenmeyen hata) defter yine komisyona düşer, komisyon "Yeniden incele" der ya da elle
  inceler. Komisyon incelemeyi beklemeden de karar verebilir. İnceleme sürerken yeni sürüm yüklenirse eskisinin sonucu atılır.
- Kural denetimi (`packages/shared/src/logbook.ts`): D03 kaydı olmayan iş günü, D04 staj dışı tarih, D05 Pazar/tatil/
  seçilmeyen gün, D06 gün eksik, D07 kopya kayıt, D12 sayfada imza/kaşe yok, D13 aynı işyerindeki başka öğrencinin
  defteriyle ≥3 gün aynı kayıt (yalnız komisyona görünür). Bilgi: D01, D08–D11.
- Arşiv/kapanış durumu: başlangıçtan önce "Staj başlamadı", bitişe kadar "Staj sürüyor", sonra defter durumları.
- Sohbet asistanı defter sorusunda son teslimi bu ayardan ve öğrencinin uzatmasından hesaplar (El Kitabı'nın 2 ay ve
  yönergenin 30 gün metinleri bilgi tabanında kaynak olarak durur ama sistemin kuralı 31 Ekim'dir).
- AI özet, yapılan işler, teknolojiler, dikkat noktaları verir; **gün ya da karar önermez**. Kabul edilen iş gününü
  komisyon girer (eksikse gerekçe zorunlu).

- Komisyonun defter kararı ekranda gördüğü sürüme işlenir; öğrenci bu arada yeni sürüm yüklediyse karar 409 ile durur.

## Sicil fişi

- İşyeri doldurur, kapalı zarfla öğrenciye verir; öğrenci zarfı komisyona teslim eder; **yalnız komisyon** açar,
  "zarf kapalı ve mühürlü" kutusunu işaretler, tarayıp yükler. Öğrenci fişi göremez;
  danışman yalnız alındığını görür, içeriği (işyeri görüşü, not, AI raporu) komisyona ve staj bürosuna açıktır.
- İnceleme defterdeki gibi arka plandadır; aynı stajın defteri inceleniyorsa onu bekler (E09 için). Fiş önce
  incelenmişse E09, defter incelenince AI çağrılmadan eklenir ve komisyona bildirilir.
- AI fişi okur ve başvuruyla karşılaştırır (bu `E` kodları ön kontrolün `E` kodlarından ayrıdır, sicil ekranına
  aittir): E01 ad/numara, E02 okunamadı, E03 imza/kaşe yok, E04 devam günü eksik, E05 olumsuz sonuç, E06 devamsızlık
  (öncelikli), E07 işyeri, E08 tarihler, E09 defter–fiş gün farkı, E10 zarf mühürsüz. Sorun varsa komisyona
  bildirim. E06–E08 komisyonca kapatılabilir (varsayılan açık).

## Bildirim, e-posta, dışa aktarım

- Her bildirim sistem içinde kaydedilir; kullanıcı Telegram'ı bağladıysa bota da gider (`/start KOD`, 15 dk).
- E-posta yalnız şunlar için gider: staj bürosu gönderimi, imzalı EK-1'in öğrenciye dönüşü ve hesap e-postaları (kayıt, davet,
  parola yenileme; Buğra, 2026-12-27). Diğer bildirimler e-postayla gitmez.
- Staj bürosuna: komisyon `/gonderimler`'den butonla tek mail = toplu EK-3 xlsx + onaylı EK-1/1A.
- Büroya giden EK-3 satırında öğrenci, staj ve işletme adı **onaylanan formdan**, işletme ayrıntıları (adres, personel, vergi,
  banka, IBAN) öğrencinin EK-3'ünden gelir; ikisi farklıysa "Gönderim özeti" sayfasına not düşer (2026-12-27).
- **İmzalı EK-1'in dönüşü** (2026-12-21, Buğra'nın isteği): staj bürosu ya da komisyon, başvuru staj bürosuna
  iletildikten sonra (gönderim `gonderildi`/`kaydedildi`) imzalı EK-1/1A'yı başvuru sayfasından yükler (PDF/PNG/JPEG;
  yeniden yükleme eskisinin yerine geçer). Öğrenci yükleyemez, yalnız kendi başvurusundakini indirir. Öğrenciye sistem
  içi + Telegram bildirimi ve dosya ekli tek e-posta (hesabındaki adrese) gider. E-posta gitmezse yükleme geçerli kalır, hata başvuru geçmişine yazılır.
- Google Sheets aktarımında TC, doğum tarihi, telefon aktarılmaz.
- Google Sheets'e her zaman taslak dışındaki bütün başvurular yazılır, listede seçili süzgeç aktarımı etkilemez (2026-12-25; önceden süzgeç
  "Komisyon onayı bekliyor"dayken tablo yalnız bekleyenlerle baştan yazılıyordu). Excel ve CSV seçili süzgeci indirir.

## Örnek belgeler

- Seed ve testlerdeki tüm belgeler sahtedir; gerçek öğrenci belgeleri yalnız biçim şablonu olarak kullanılır, içeriği
  hiçbir yere kopyalanmaz (Buğra, 2026-12-21).
- Komisyon yeni örnek belge yükleyebilir; sistem kişisel bilgiyi ayıklayıp yalnız yapıyı ve sahte örneği saklar, yüklenen
  ham dosya kalıcı saklanmaz ve yalnız komisyon görür (Buğra, 2026-12-21). Ayıklama için belge metni dil modeline gider
  (önce kurallarla numara/telefon/e-posta/IBAN/tarih silinir); taranmış belgede görüntü okuma için sayfalar da gider.

## Hocadan / Buğra'dan beklenenler

- Geçmiş yılların soru-cevapları (hocadan gelecek; asistan SSS'sine eklenecek).
- Gerçek defter/form/Excel örnekleri (Buğra).
- Açık sorular: Pazartesi dışı başlangıç, transkript güncelliği, Microsoft 365 girişi, ekip/dil kararı
  (iskelet TypeScript ile kuruldu).
