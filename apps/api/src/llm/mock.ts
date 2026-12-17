import { extractEntries, foldTr, type LogbookAiSummary } from '@baun-staj/shared';
import type {
  ChatMessage,
  DocumentImage,
  DocumentReviewInput,
  DocumentReviewResult,
  EvaluationReviewInput,
  EvaluationReviewResult,
  LlmProvider,
  LogbookSummaryInput,
} from './types.js';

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

  async chat(_messages: ChatMessage[]): Promise<string> {
    return 'Sohbet asistanı geliştirme modunda (LLM_PROVIDER=mock).';
  }
}
