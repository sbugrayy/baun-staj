import type { DocumentKind, FindingStatus } from '@baun-staj/shared';
import type { ChecklistItem } from '../checklist/load.js';

export interface DocumentImage {
  mimeType: 'image/png' | 'image/jpeg';
  base64: string;
}

export interface DocumentReviewInput {
  kind: DocumentKind;
  /** Sayfa görüntüleri (PDF ise sayfalar PNG'ye çevrilir). */
  images: DocumentImage[];
  /** Görüntüye ek olarak metin içerik (ör. xlsx hücreleri). */
  text?: string;
  items: ChecklistItem[];
  /** Öğrencinin başvuru formunda yazdıkları; çapraz kontrol için. */
  formContext: Record<string, unknown>;
}

export interface DocumentReviewResult {
  findings: { itemId: string; status: Exclude<FindingStatus, 'uygulanmaz'>; message?: string }[];
  /** Belgeden okunan alanlar (komisyon ekranında gösterilir). */
  extracted?: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * LLM sağlayıcı soyutlaması. Evren, OpenAI ya da yerel bir model bu arayüzü
 * uygulayarak değiştirilebilir; uygulama kodu sağlayıcıyı bilmez.
 */
export interface LlmProvider {
  readonly name: string;
  readonly visionModel: string;
  reviewDocument(input: DocumentReviewInput): Promise<DocumentReviewResult>;
  chat(messages: ChatMessage[]): Promise<string>;
}
