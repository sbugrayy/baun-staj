import type { ChatMessage, DocumentReviewInput, DocumentReviewResult, LlmProvider } from './types.js';

/**
 * API anahtarı olmadan geliştirme ve test için. Belge maddelerini
 * "kontrol_edilemedi" olarak işaretler; böylece kural motoru tek başına
 * çalışır ve belgeye dayalı maddeler komisyona not olarak düşer.
 */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly visionModel = 'mock';

  async reviewDocument(input: DocumentReviewInput): Promise<DocumentReviewResult> {
    return {
      findings: input.items.map((i) => ({
        itemId: i.id,
        status: 'kontrol_edilemedi' as const,
        message: 'Belge içeriği AI ile incelenmedi (LLM_PROVIDER=mock). Komisyon elle kontrol etmeli.',
      })),
    };
  }

  async chat(_messages: ChatMessage[]): Promise<string> {
    return 'Sohbet asistanı geliştirme modunda (LLM_PROVIDER=mock).';
  }
}
