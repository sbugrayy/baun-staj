import { DOCUMENT_LABELS, trDate } from '@baun-staj/shared';
import type { DocumentReviewInput, LogbookSummaryInput } from './types.js';

export function documentReviewSystemPrompt(): string {
  return [
    'Sen Balıkesir Üniversitesi Bilgisayar Mühendisliği staj komisyonu için çalışan bir evrak ön kontrol asistanısın.',
    'Görevin: verilen staj evrakını yalnızca verilen kontrol maddelerine göre incelemek.',
    'Başvuruyu ASLA kabul etmezsin, yalnızca bulgu raporlarsın; son kararı komisyon verir.',
    'Her madde için durum: "gecti" (madde sağlanıyor), "hata" (açıkça sağlanmıyor) veya "kontrol_edilemedi" (belge okunamıyor, alan görünmüyor ya da emin değilsin).',
    'Emin olmadığın durumda "hata" değil "kontrol_edilemedi" seç. Uydurma bilgi yazma.',
    '"hata" için öğrenciye hitap eden, kısa, somut ve Türkçe bir gerekçe yaz (hangi alan, ne bulundu, ne olmalı).',
    'Yanıtın YALNIZCA şu biçimde geçerli bir JSON olsun:',
    '{"extracted": {"alan_adi": "değer"}, "findings": [{"itemId": "G03", "status": "gecti|hata|kontrol_edilemedi", "message": "..."}]}',
  ].join('\n');
}

export function documentReviewUserPrompt(input: DocumentReviewInput): string {
  const items = input.items
    .map((i) => `- ${i.id} — ${i.baslik}\n  Kural: ${i.kural}${i.nasil ? `\n  Nasıl: ${i.nasil}` : ''}`)
    .join('\n');
  return [
    `Belge türü (öğrencinin yüklediği alan): ${DOCUMENT_LABELS[input.kind]}`,
    `Öğrencinin başvuru formundaki bilgiler (çapraz kontrol için): ${JSON.stringify(input.formContext)}`,
    input.text ? `Belgenin metin içeriği:\n${input.text.slice(0, 20_000)}` : '',
    `Kontrol maddeleri:\n${items}`,
    'Her madde için bir bulgu döndür.',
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

/** Model yanıtından ilk JSON nesnesini çıkarır (```json bloklarını da tolere eder). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Model yanıtında JSON bulunamadı');
  return JSON.parse(text.slice(start, end + 1));
}
