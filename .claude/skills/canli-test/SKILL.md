---
name: canli-test
description: BAÜ Staj uygulamasını (yerel ya da canlı :8080) tarayıcıdan uçtan uca test et; öğrenci ve komisyon akışlarını sahte belgelerle yürüt, hataları raporla.
---

# Canlı / uçtan uca test

Bu repoda "sistemi test et", "canlıyı dene", "uçtan uca test" denince kullan. Önce duman testi, sonra tam akış.

## 0. Nereden erişilir

- Bulut konteyner canlının `157.173.119.163:8080` portuna **erişemez** (443 dışı portlar kapalı). Canlı test
  Buğra'nın bilgisayarından yapılır: Claude masaüstündeki Playwright MCP eklentisi
  (`mcp__remote-devices__plugin_*_playwright__*`) ya da Remote Control. Yerelde `pnpm dev` (:5173) yeter.
- Dosya yüklemek için sahte belgeleri `/mnt/project-files/e2e-test/` altına üret, `device_commit_files` ile
  `C:\Users\bugra\Documents\GitHub\baun-staj-e2e\` klasörüne koy, `setInputFiles` ile o yoldan yükle.
- Canlıda giriş parolalıdır: Buğra **Yönetim** sayfasından örnek hesaplara parola verir. Yerelde mock: `/` ekranında kullanıcının adına bas (öğrenci: Ayşe, Mehmet, Zeynep, Can, Elif; komisyon: "Dr. Öğr.
  Üyesi Komisyon Üyesi"; danışman; staj bürosu). Rol değiştirirken çerezleri temizle.

## 1. Duman testi (veri yazmaz)

`BASE_URL=<adres> pnpm e2e` (bkz. `e2e/smoke.spec.ts`). Kırmızıysa önce onu çöz.

## 2. Tam akış (veri yazar; canlıda Buğra onaylamadan yapma)

Sahte belge üretimi: `pnpm --filter @baun-staj/api ornek-belgeler <klasör>` gerçekçi seti yazar (EK-1/EK-1A dijital ve
taranmış, EK-3 xlsx, staj defteri ve sicil fişi dijital ve taranmış; taranmış sürüm için `pdftoppm` gerekir).
Kendi kayıtların için `src/lib/sample-docs.ts` (`ek1Pdf`, `logbookPdf`, `evaluationPdf`, `scanPdf`); TCKN için `fakeTckn`.
Tüm kişi ve numaralar sahte olmalı.

1. **Öğrenci başvurusu:** yeni başvuru → "Gün sayısına göre hesapla" (15 Temmuz düşmeli, 20 iş günü) → EK-1 PDF +
   EK-3 xlsx yükle → "Ön kontrole gönder" (canlıda 2–3 dk sürer) → bulguları oku → gerekçeyle komisyona gönder.
2. **Komisyon:** başvuruyu onayla; öğrenciye yönelik metin ("başvurunuz…") komisyona görünmemeli.
3. **Staj bürosu gönderimi:** `/gonderimler`; SMTP yoksa .eml kaydedilir. 500 yerine 409 + öğrenci adı beklenir.
4. **Defter:** geçmiş tarihli (bitmiş) bir staj aç; son teslim geçtiyse "süre geçti" görünmeli → komisyon süreyi
   uzatır → öğrenci defter PDF'ini yükler → AI özeti ve D-kodları (kopya kayıt D07 vb.) gelir → komisyon kararı.
5. **Sicil fişi:** komisyon "Zarfı açtım" → PDF yükle → AI incelemesi (E-kodları). Öğrenci fişi görmemeli.
6. **Arşiv / CSV / Sheets / Excel:** TC, doğum tarihi, telefon dışa aktarımda olmamalı.
7. **Takvim, Evrak:** sayfa açılıyor, bağlantılar dolu.
8. **Asistan:** bitiş tarihi, defter son teslimi, Cumartesi sorusu; hesap kartı doğru mu, kaynak gösteriyor mu.
9. **Telegram:** token yoksa "Bağlanmayı benzet" + "Deneme mesajı gönder".

Her adımda 4xx/5xx yanıtları ve konsol hatalarını topla; süreleri not et (AI çağrıları için).

## 3. Rapor

Bulguları önem sırasıyla yaz (ne, nerede, kanıt), düzeltmeleri tek PR'da topla, `docs/durum.md`'ye canlıda
gereken adımları ekle. Testte oluşturulan kayıtları raporda listele (ör. "E2E test" gerekçeli başvurular).
