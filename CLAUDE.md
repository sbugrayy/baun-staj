# BAÜ Staj — Claude talimatları

Balıkesir Üniversitesi Bilgisayar Mühendisliği zorunlu staj sürecini yürüten web uygulaması (İleri İnternet Programlama
ders projesi, hoca kapsamlı istiyor). Sahibi Buğra (`sbugrayy`). Arayüz, kod yorumları, commit ve PR metinleri Türkçe.

Buğra rahatsız edilmek istemiyor: yalnız kararı onun olan soruları sor, gerisini kendin bitir ve sonucu bildir.

## Değişmez ilkeler

- **AI kabul etmez.** Yalnız hata bulursa gerekçesiyle geri çevirir; öğrenci gerekçe yazıp ısrar edebilir, son onay
  her zaman Staj Komisyonu'nundur. Defter ve sicil fişinde de AI yalnız özet/uyarı verir, gün ya da karar önermez.
- **İş günü:** Pazar ve resmi tatiller hiç sayılmaz (ör. 15 Temmuz). Arife için yarım gün kuralı yoktur, arife tam
  iş günüdür. Cumartesi yalnız işyeri çalışıyorsa (formda "E") sayılır. Bir staj tam 20 iş günüdür.
- **Takvim:** başvuru penceresi sabit kural değildir, oidb.balikesir.edu.tr/akademik-takvim'den türetilir. Çekim
  yalnız komisyonun "Takvimi şimdi çek" butonuyla olur (zamanlanmış çekim yok). AI yalnız içinde bulunulan eğitim
  yılını (Eylül'de başlar) okur; geçmiş yıllar onay beklemez. Türetilen pencere komisyon onaylamadan kullanılmaz.
- **Defter** son teslimi staj bitişinden sonraki ilk 31 Ekim'dir; sonrasında o dönem ilk yükleme reddedilir.
- **Sicil fişi** kapalı zarfla gelir; yalnız komisyon yükler, AI okur ve sorun varsa komisyona bildirir. Öğrenci fişi görmez.
- **E-posta** yalnız staj bürosuna (toplu EK-3 + onaylı EK-1/1A), öğrenciye imzalı EK-1/1A eki ve hesap işleri (kayıt, davet,
  parola yenileme) için gider.
  Diğer bildirimler sistem içi + Telegram.
- **Giriş:** e-posta + parola. Öğrenci okul (`numara@baun.edu.tr`) ya da kendi e-postasıyla kendisi kaydolur; akademisyen ve staj bürosu
  yalnız yöneticinin (Buğra, tek kişi) davetiyle girer, rol kayıt formundan seçilemez. Yönetici komisyonun her yetkisine sahiptir.
  Yöneticinin bilgisi ve parola bağlantıları repoya, PR'a, CI/deploy günlüğüne yazılmaz (repo public).
- **Veri:** tüm örnek kişiler ve numaralar sahtedir; gerçek kişisel veri, anahtar ya da `.env` repoya girmez.
  TC/doğum tarihi/telefon dışa aktarılmaz.

Ayrıntı ve gerekçeler: [docs/is-kurallari.md](docs/is-kurallari.md). Bir kural değişirse önce orayı güncelle.

## Belgeler (ne zaman okunur)

| Belge | Ne zaman |
| --- | --- |
| [docs/is-kurallari.md](docs/is-kurallari.md) | Kontrol maddesi, tarih/iş günü, defter, sicil fişi, takvim mantığına dokunurken |
| [docs/mimari.md](docs/mimari.md) | Yeni modül, göç, LLM çağrısı, Evren modeli seçerken |
| [docs/calisma-akisi.md](docs/calisma-akisi.md) | Branch, test, PR açma ve birleştirme öncesi (her PR'da) |
| [docs/durum.md](docs/durum.md) | İşe başlarken: açık PR'lar, VPS'te eksikler, bekleyen kararlar |
| [docs/kurulum.md](docs/kurulum.md) | VPS / Docker / `.env` işlerinde |
| [docs/orkestra.md](docs/orkestra.md) | Kod işini agy'ye (Antigravity CLI) devretmeden ya da büyük dosyayı analiste vermeden önce |
| [README.md](README.md) | Kullanıcıya dönük özellik anlatımı (modül tablosu dahil) |

## Kod haritası: graphify

`graphify-out/graph.json` kodun bilgi grafiğidir; oturum açılışında `.claude/hooks/graphify-oturum.mjs` onu kurar ve
günceller (git'e girmez). Kod sorusunda ilk grep ya da dosya okumasından önce grafiği kullan:
`graphify def AD`, `graphify callers AD`, `graphify importers DOSYA`, `graphify tests AD`, `graphify outline DOSYA`
(kesin konum), `graphify query "<soru>"` (birden çok dosyaya yayılan özellik), `graphify explain "<kavram>"`.
Ham dosyayı yalnız bu komutların gösterdiği satırlar için aç. Alt ajan istemlerine de bu kuralı yaz.
Kodu değiştirdikten sonra `graphify update .` çalıştır (yerel AST, API maliyeti yok). Ayrıntı: `/graphify` skill'i.

## Her PR'da zorunlu

1. `pnpm typecheck && pnpm test && pnpm build` geçer.
2. `graphify update .` çalışır (CI de her PR'da grafiği üretip artifact olarak yükler).
   Commit ve PR metnine oturum bilgisi (Claude-Session satırı, oturum bağlantısı) yazılmaz (Buğra, 2026-12-17).
3. **Bu dosya ve `docs/` güncel tutulur:** yeni iş kuralı, Buğra kararı, göç, ortam değişkeni, açık iş ya da
   tamamlanan madde varsa ilgili belgeye aynı PR'da yazılır; `docs/durum.md` her PR'da güncellenir. Bilgi tek yerde
   durur: buraya yalnız her oturumda gereken kuralları ve belgelere bağlantıları koy.
4. Akışın tamamı (branch adı, göç numarası, PR gövdesi, birleştirme): [docs/calisma-akisi.md](docs/calisma-akisi.md).
   Kısayol: `/pr-oncesi` skill'i bu listeyi adım adım yürütür.

## Komutlar

`pnpm dev` (API :3000, web :5173) · `pnpm db:seed` · `pnpm test` (gerçek PostgreSQL, `TEST_DATABASE_URL`) ·
`pnpm typecheck` · `pnpm build` · `pnpm e2e` (Playwright duman testi, `BASE_URL`). Gereksinimler README'de.

## Dokunma

- Canlı: `https://staj.bugrayildirim.tr`, Oracle sunucusu `130.162.62.55` (`~/baun-staj`, Docker Compose, yalnız `127.0.0.1:8080`;
  80/443 ortak Caddy'de). Aynı sunucuda game jam uygulaması da var (`~/jamhane`, `jam.` ve `oyun.bugrayildirim.tr`,
  `127.0.0.1:4000/4001`; ayrı repo) ve portfolyo (`~/portfolyo`, `bugrayildirim.tr`, `127.0.0.1:4100`; ayrı repo). **Oradaki Minecraft sunucusuna (25565) dokunma, sunucuyu yeniden başlatma.**
- Eski VPS `157.173.119.163`: staj API'si durdurulmuş, verisi yedek olarak duruyor. **API'yi yeniden açma (Telegram botu çakışır); 80
  (nginx) uygulamasına dokunma.** 443 yalnız eski game jam adreslerini yenisine yönlendirir.
- Küçük düzeltmeler (belge, metin, yorum, küçük kod düzeltmesi) PR açılmadan doğrudan `main`'e commit edilir (Buğra, 2026-12-28);
  kod değiştiyse önce testler geçer. Yeni özellik, göç ve büyük değişiklikler kendi `claude/...` branch'inde, taslak PR ile.
  `main`'e birleşen her commit CI geçince canlıya otomatik dağıtılır (`.github/workflows/deploy.yml`).
- Evren API anahtarı yalnız sunucudaki `.env`'de durur; sohbete, koda, issue'ya yazılmaz.
