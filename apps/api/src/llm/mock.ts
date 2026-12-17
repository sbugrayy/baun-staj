import { extractEntries, foldTr, type LogbookAiSummary } from '@baun-staj/shared';
import type { ChatMessage, DocumentReviewInput, DocumentReviewResult, LlmProvider, LogbookSummaryInput } from './types.js';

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

  async chat(_messages: ChatMessage[]): Promise<string> {
    return 'Sohbet asistanı geliştirme modunda (LLM_PROVIDER=mock).';
  }
}
