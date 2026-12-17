import { DOCUMENT_LABELS, trDate } from '@baun-staj/shared';
import type { DocumentReviewInput, EvaluationReviewInput, LogbookSummaryInput } from './types.js';

export function documentReviewSystemPrompt(): string {
  return [
    'Sen Balıkesir Üniversitesi Bilgisayar Mühendisliği staj komisyonu için çalışan bir evrak ön kontrol asistanısın.',
    'Komisyon üyeleriyle aynı ölçütlerle karar vermen için sana denetim kuralları ve ortak tanımlar verilir.',
    'Görevin iki parçalı: (1) istenen alanları belgeden YAZILDIĞI GİBİ okumak, (2) yalnızca verilen kontrol maddelerine karar vermek.',
    'Başvuruyu ASLA kabul etmezsin, yalnızca bulgu raporlarsın; son kararı komisyon verir.',
    'Alan okurken: değeri düzeltme, biçimlendirme ya da tamamlama yapma; boşsa boş metin ("") yaz. Alana kaşe basılmışsa kaşede okunan metni yaz.',
    '"*_var" ile biten alanlar için true ya da false yaz.',
    'Her madde için durum: "gecti" (madde doğru), "hata" (madde yanlış) veya "kontrol_edilemedi" (belge okunamıyor, alan görünmüyor ya da emin değilsin).',
    'Emin olmadığın durumda "hata" değil "kontrol_edilemedi" seç. Uydurma bilgi yazma.',
    'Her bulgu için öğrenciye hitap eden, kısa, somut ve Türkçe bir gerekçe yaz (hangi alan, ne bulundu, ne olmalı). "gecti" için de kısa gerekçe yaz.',
    'Yanıtın YALNIZCA şu biçimde geçerli bir JSON olsun:',
    '{"extracted": {"alan_adi": "değer"}, "findings": [{"itemId": "M19", "status": "gecti|hata|kontrol_edilemedi", "message": "..."}]}',
  ].join('\n');
}

export function documentReviewUserPrompt(input: DocumentReviewInput): string {
  const items = input.items
    .map((i) => {
      const kosul = i.kosullar.length ? i.kosullar.map((k) => `    • ${k}`).join('\n') : `    • ${i.kural}`;
      return `- ${i.id}${i.no !== undefined ? ` (madde ${i.no})` : ''} — ${i.baslik}\n${kosul}${i.nasil ? `\n  Nasıl: ${i.nasil}` : ''}`;
    })
    .join('\n');
  const defs = input.definitions && Object.keys(input.definitions).length
    ? `Ortak tanımlar:\n${Object.entries(input.definitions).map(([k, v]) => `- ${k}: ${v}`).join('\n')}`
    : '';
  const fields = input.fields
    ? `Belgeden okunacak alanlar ("extracted" altında, anahtarlar aynen):\n${Object.entries(input.fields).map(([k, v]) => `- ${k}: ${v}`).join('\n')}`
    : '';
  return [
    `Belge türü (öğrencinin yüklediği alan): ${DOCUMENT_LABELS[input.kind]}`,
    `Öğrencinin başvuru formundaki bilgiler (çapraz kontrol için): ${JSON.stringify(input.formContext)}`,
    defs,
    input.evidence?.length ? `PDF dosyasının iç yapısı (sistem incelemesi):\n${input.evidence.map((e) => `- ${e}`).join('\n')}` : '',
    input.text ? `Belgenin metin içeriği:\n${input.text.slice(0, 20_000)}` : '',
    fields,
    items ? `Kontrol maddeleri:\n${items}` : 'Bu belge için karar verilecek madde yok; yalnızca alanları oku ("findings": []).',
    items ? 'Her madde için bir bulgu döndür.' : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function logbookSystemPrompt(): string {
  return [
    'Sen Balıkesir Üniversitesi Bilgisayar Mühendisliği staj komisyonuna yardım eden bir asistansın.',
    'Görevin: öğrencinin staj defterini okuyup komisyon üyesinin hızlıca değerlendirebilmesi için ÖZET çıkarmak.',
    'Stajı ya da defteri ASLA kabul veya reddetmezsin, not ya da gün sayısı önermezsin; kararı komisyon verir.',
    'Yalnızca defterde yazanı özetle, uydurma bilgi ekleme. Emin olmadığın şeyi yazma.',
    '"concerns" alanına komisyonun bakması gereken somut noktaları yaz: mühendislikle ilgisiz ya da çok yüzeysel işler,',
    'günler arasında çelişki, staj yeri/tarih tutarsızlığı, imza-kaşe eksikliği (görüntü verildiyse), anlamsız ya da şablon metin.',
    'Kural denetiminin zaten bulduğu tarih/gün eksiklerini tekrar etme.',
    'Yanıtın YALNIZCA şu biçimde geçerli bir JSON olsun (Türkçe):',
    '{"summary": "4-8 cümlelik özet: hangi işyerinde, hangi ekipte, hangi işler yapıldı, öğrencinin kendi katkısı",',
    ' "topics": ["yapılan iş başlıkları, en fazla 8"], "technologies": ["kullanılan araç/dil/teknoloji, en fazla 12"],',
    ' "concerns": ["dikkat edilecek nokta, en fazla 6; yoksa boş dizi"]}',
  ].join('\n');
}

export function logbookUserPrompt(input: LogbookSummaryInput): string {
  const c = input.ctx;
  return [
    `Öğrenci: ${c.fullName} (${c.studentNo})`,
    `Onaylı staj: ${c.companyName}, ${trDate(c.startDate)} – ${trDate(c.endDate)}, ${c.declaredDays} iş günü`,
    input.ruleWarnings.length ? `Kural denetiminin bulduğu uyarılar:\n${input.ruleWarnings.map((w) => `- ${w}`).join('\n')}` : '',
    input.text.trim()
      ? `Defterin metni:\n${input.text.slice(0, 60_000)}`
      : 'Defterin metni çıkarılamadı (taranmış). Ekteki sayfa görüntülerini oku.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function transcribeSystemPrompt(): string {
  return [
    'Sen taranmış ya da telefonla fotoğrafı çekilmiş staj defteri sayfalarını metne çeviren bir okuyucusun.',
    'Her sayfadaki basılı ve el yazısı metni olduğu gibi, yorum katmadan yaz. Özetleme, düzeltme yapma.',
    'Her sayfanın başına "=== Sayfa N ===" satırı koy (N verilen sayfa numarası).',
    'Günlük kayıtların tarihini kendi satırının başına GG.AA.YYYY biçiminde yaz (ör. "Tarih: 06.07.2026").',
    'Okuyamadığın kelime yerine [okunamadı] yaz. Sayfada imza veya kaşe varsa ayrı satıra [imza] / [kaşe] yaz.',
    'Yalnızca metni döndür; açıklama ekleme.',
  ].join('\n');
}

export function evaluationSystemPrompt(): string {
  return [
    'Sen Balıkesir Üniversitesi Bilgisayar Mühendisliği staj komisyonuna yardım eden bir asistansın.',
    'Görevin: işyerinin doldurduğu STAJ SİCİL FİŞİNİ (işyeri değerlendirme formu) okuyup alanları çıkarmak ve',
    'komisyonun dikkat etmesi gereken noktaları yazmak. Stajı kabul ya da reddetmezsin, not önermezsin.',
    'Okuyamadığın ya da formda olmayan alan için null yaz; tahmin etme.',
    'Tarihleri YYYY-AA-GG biçiminde yaz. overallResult: başarılı/olumlu/geçti ise "olumlu", başarısız/olumsuz ise "olumsuz", yoksa null.',
    'hasSignature / hasStamp: görüntüde işyeri yetkilisinin imzası / işyeri kaşesi ya da mührü görünüyor mu (görüntü yoksa null).',
    '"concerns": silinti/kazıntı, farklı kalemle düzeltme, boş bırakılmış zorunlu alanlar, düşük notlar, olumsuz görüşler, başvuruyla çelişki gibi somut noktalar (en fazla 6).',
    'Yanıtın YALNIZCA şu biçimde geçerli bir JSON olsun:',
    '{"extract": {"studentName": null, "studentNo": null, "companyName": null, "startDate": null, "endDate": null, "attendedDays": null, "absentDays": null, "overallResult": null, "hasSignature": null, "hasStamp": null}, "concerns": []}',
  ].join('\n');
}

export function evaluationUserPrompt(input: EvaluationReviewInput): string {
  const c = input.ctx;
  return [
    `Onaylı başvuru (karşılaştırma için): ${c.fullName} (${c.studentNo}), ${c.companyName}, ${trDate(c.startDate)} – ${trDate(c.endDate)}, ${c.declaredDays} iş günü.`,
    input.text.trim() ? `Fişin metin katmanı:\n${input.text.slice(0, 20_000)}` : 'Fişin metin katmanı yok; ekteki görüntüleri oku.',
  ].join('\n\n');
}

/** Model yanıtından ilk JSON nesnesini çıkarır (```json bloklarını da tolere eder). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Model yanıtında JSON bulunamadı');
  return JSON.parse(text.slice(start, end + 1));
}
