# Sohbet asistanı bilgi tabanı

Bu klasördeki `.md` dosyaları sohbet asistanının cevap verirken dayandığı metinlerdir.
Sunucu açılışta ve komisyon "Yeniden indeksle" dediğinde dosyaları `## ` başlıklarına göre
parçalara böler, gömer (embedding) ve aranabilir yapar. README.md indekslenmez.

Her dosyanın ilk satırları ön bilgi (front matter) taşır:

```
---
baslik: Görünen kaynak adı
kaynak: https://... (isteğe bağlı, cevapta bağlantı olarak gösterilir)
oncelik: 1   # çelişkide hangi kaynağın esas alınacağı; küçük sayı önce gelir
---
```

Kurallar:
- Tarih hesabı (bitiş günü, iş günü sayısı, başvuru penceresi) bu dosyalara yazılmaz; asistan
  bunları tatil tablosu ve komisyonun onayladığı akademik takvimden kendisi hesaplar.
- Bir bilgi değişirse dosyayı düzenleyip "Yeniden indeksle"ye basmak yeterlidir.
- Kısa soru-cevaplar için dosya yerine arayüzdeki "SSS" bölümü kullanılabilir.
