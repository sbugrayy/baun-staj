import { extractEntries, foldTr, type LogbookAiSummary } from '@baun-staj/shared';
import { fakeTckn } from '../lib/demo-applications.js';
import type {
  ChatMessage,
  DocumentImage,
  DocumentReviewInput,
  DocumentReviewResult,
  EvaluationReviewInput,
  EvaluationReviewResult,
  LlmProvider,
  LogbookSummaryInput,
  SampleKind,
  TemplateExtractInput,
  TemplateStructure,
} from './types.js';

const MOCK_KIND_TITLES: Record<SampleKind, string> = {
  ek1: 'Zorunlu Staj Kabul Formu (EK-1)',
  ek1a: 'Zorunlu Staj Kabul Formu (EK-1A)',
  ek3: 'Staj ve İşsizlik Fonu Katkı Listesi (EK-3)',
  defter: 'Staj Defteri Örneği',
  sicil: 'Staj Sicil Fişi Örneği',
  diger: 'Örnek Staj Belgesi',
};

/** Etikete göre sabit, uydurma Türkçe sahte örnek değer üretir (mock ve son savunma için ortak). */
export function fakeSampleForLabel(label: string): string {
  const k = foldTr(label);
  if (/(^|[^a-z])(tc|t\.\s*c\.?|kimlik\s*no|tc\s*kimlik)/.test(k)) return fakeTckn('100000001');
  if (/(ogrenci\s*(no|numara)|ogr\.?\s*no)/.test(k)) return '202199900001';
  if (/(firma|isletme|isyeri|kurum|staj\s*yeri)/.test(k)) return 'Örnek Yazılım Ltd. Şti.';
  if (/(bolum)/.test(k)) return 'Bilgisayar Mühendisliği';
  if (/(e-?posta|mail)/.test(k)) return 'ornek@ornek.invalid';
  if (/(adres)/.test(k)) return 'Örnek Mah. Deneme Cad. No: 1, Balıkesir';
  if (/(telefon|tel\b|gsm)/.test(k)) return '0266 000 00 00';
  if (/(ad\s*soyad|adi\s*soyadi|soyad|ogrenci\s*adi|yetkili|sorumlu|danisman)/.test(k)) return 'Deniz Örnek';
  if (/(tarih|dogum|baslama|bitis)/.test(k)) return '01.07.2026';
  if (/(^|[^a-z])adi?($|[^a-z])/.test(k)) return 'Deniz Örnek';
  return 'Örnek değer';
}

/** Mock özetin tanıdığı teknolojiler (defter metninde geçiyorsa listelenir). */
const TECH = [
  'Python', 'Java', 'C#', 'C++', 'JavaScript', 'TypeScript', 'React', 'Angular', 'Vue', 'Node.js', '.NET', 'Spring',
  'Django', 'Flask', 'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Docker', 'Kubernetes', 'Git', 'Linux', 'REST',
  'GraphQL', 'Jenkins', 'Jira', 'Postman', 'Swagger', 'Flutter', 'Kotlin', 'Swift', 'Excel', 'Power BI', 'AWS', 'Azure',
  'Jest', 'Selenium', 'Figma', 'Wireshark', 'Cisco', 'Arduino',
];

/**
 * API anahtarı olmadan geliştirme ve test için. Belge maddelerini
 * "kontrol_edilemedi" olarak işaretler; böylece kural motoru tek başına
 * çalışır ve belgeye dayalı maddeler komisyona not olarak düşer.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly visionModel = 'mock';
  readonly textModel = 'mock';

  async reviewDocument(input: DocumentReviewInput): Promise<DocumentReviewResult> {
    return {
      findings: input.items.map((i) => ({
        itemId: i.id,
        status: 'kontrol_edilemedi' as const,
        message: 'Belge içeriği AI ile incelenmedi (LLM_PROVIDER=mock). Komisyon elle kontrol etmeli.',
      })),
    };
  }

  /** API anahtarı yokken: defterden çıkarımla basit bir özet üretir (gerçek AI değildir, ekranda belirtilir). */
  async summarizeLogbook(input: LogbookSummaryInput): Promise<LogbookAiSummary> {
    const entries = extractEntries(input.text);
    const folded = foldTr(input.text);
    const technologies = TECH.filter((t) => new RegExp(`(^|[^a-z0-9])${foldTr(t).replace(/[.+#]/g, '\\$&')}($|[^a-z0-9])`).test(folded));
    const firstSentence = (t: string) => {
      // Gün adı ve "Yapılan çalışma:" gibi başlıkları atla
      const body = t
        .replace(/^\s*(pazartesi|sal[ıi]|[çc]ar[şs]amba|per[şs]embe|cuma|cumartesi|pazar)\b[\s,:-]*/i, '')
        .replace(/^\s*(yap[ıi]lan\s+(i[şs]|[çc]al[ıi][şs]ma)(lar)?|a[çc][ıi]klama|konu)\s*:\s*/i, '');
      return (body.split(/(?<=[.!?])\s/)[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    };
    const topics = [...new Set(entries.map((e) => firstSentence(e.text)).filter((s) => s.length > 10))].slice(0, 6);
    const c = input.ctx;
    const summary = input.text.trim()
      ? `[Deneme modu — AI kullanılmadı] ${c.fullName}, ${c.companyName} işyerindeki stajı için ${entries.length} günlük kayıt yazmış. ` +
        (topics.length ? `İlk kayıtlarda: ${topics.slice(0, 3).join(' ')}` : '')
      : '[Deneme modu — AI kullanılmadı] Defter taranmış görüntü; metin okunamadı. Komisyon defteri elle okumalı.';
    return { summary: summary.trim(), topics, technologies, concerns: [] };
  }

  /** Görüntü okuyamaz: taranmış defterde tarih denetimi yapılamaz, ekranda belirtilir. */
  async transcribePages(_images: DocumentImage[], _firstPageNo: number): Promise<string> {
    return '';
  }

  /** Görüntü okuyamaz; metin katmanı varsa basit kalıplarla alanları çıkarır (deneme verisi için). */
  async reviewEvaluationForm(input: EvaluationReviewInput): Promise<EvaluationReviewResult> {
    const t = input.text;
    const m = (re: RegExp) => re.exec(t)?.[1]?.trim() ?? null;
    const no = m(/(?:ogrenci|öğrenci)\s*no\s*[:.]?\s*(\d{6,})/i) ?? m(/\((\d{9,})\)/);
    const days = m(/devam\s*(?:ettigi|ettiği)\s*g[uü]n\s*[:.]?\s*(\d+)/i);
    const absent = m(/devams[iı]zl[iı]k\s*[:.]?\s*(\d+)/i);
    const result = /genel\s*de[gğ]erlendirme\s*[:.]?\s*(ba[sş]ar[iı]s[iı]z|olumsuz)/i.test(t)
      ? 'olumsuz'
      : /genel\s*de[gğ]erlendirme\s*[:.]?\s*(ba[sş]ar[iı]l[iı]|olumlu)/i.test(t)
        ? 'olumlu'
        : null;
    return {
      extract: {
        studentName: m(/(?:ogrenci|öğrenci)(?:\s*ad[iı]\s*soyad[iı])?\s*:\s*([^(\n]+?)\s*(?:\(|\s{2,}|$)/im),
        studentNo: no,
        companyName: m(/(?:isyeri|işyeri)\s*[:.]\s*([^\n]+?)(?:\s{2,}|$)/im),
        startDate: null,
        endDate: null,
        attendedDays: days ? Number(days) : null,
        absentDays: absent ? Number(absent) : null,
        overallResult: result,
        hasSignature: t ? /imza/i.test(t) : null,
        hasStamp: t ? /ka[sş]e|m[uü]h[uü]r/i.test(t) : null,
      },
      concerns: [],
    };
  }

  /** Etiket/başlık çıkarımı (mock): özgün metni paragraflara kopyalamaz, değerleri sabit sahte verilerle doldurur. */
  async extractTemplate(input: TemplateExtractInput): Promise<TemplateStructure> {
    const lines = input.text
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const headings: string[] = [];
    const seenHeadings = new Set<string>();
    const fields: { label: string; sample: string }[] = [];
    const seenLabels = new Set<string>();

    const addField = (rawLabel: string) => {
      if (fields.length >= 80) return;
      const label = rawLabel.replace(/\s+/g, ' ').trim().slice(0, 400);
      if (label.length < 2 || label.length > 80 || /^\[[A-Z_]+\]$/.test(label)) return;
      const key = foldTr(label);
      if (seenLabels.has(key)) return;
      seenLabels.add(key);
      fields.push({ label, sample: fakeSampleForLabel(label) });
    };

    for (const line of lines) {
      const colonMatch = /^([^:|\n]{2,80}?)\s*:\s*(.+)$/.exec(line);
      if (colonMatch && colonMatch[1] && !/^https?$/i.test(colonMatch[1].trim())) {
        addField(colonMatch[1]);
        continue;
      }
      if (line.includes(' | ')) {
        const parts = line
          .split(' | ')
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length >= 2 && parts[0]) {
          addField(parts[0]);
          if (parts.length === 4 && parts[2]) addField(parts[2]);
          continue;
        }
      }
      const withoutTags = line.replace(/\[[A-Z_]+\]/g, '').trim();
      const letters = withoutTags.match(/\p{L}/gu) ?? [];
      if (
        letters.length >= 3 &&
        line.length <= 160 &&
        withoutTags === withoutTags.toLocaleUpperCase('tr-TR') &&
        withoutTags !== withoutTags.toLocaleLowerCase('tr-TR')
      ) {
        const h = line.slice(0, 400);
        const key = foldTr(h);
        if (!seenHeadings.has(key) && headings.length < 40) {
          seenHeadings.add(key);
          headings.push(h);
        }
      }
    }

    return {
      title: headings[0] ?? MOCK_KIND_TITLES[input.kind],
      headings,
      fields,
      paragraphs: [],
    };
  }

  async chat(_messages: ChatMessage[]): Promise<string> {
    return 'Sohbet asistanı geliştirme modunda (LLM_PROVIDER=mock).';
  }
}
