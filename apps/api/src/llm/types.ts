import type { DocumentKind, EvaluationExtract, FindingStatus, LogbookAiSummary, LogbookContext } from '@baun-staj/shared';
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
  /** Belgeden okunması istenen alanlar (anahtar → açıklama); yanıtta `extracted` altında döner. */
  fields?: Record<string, string>;
  /** Denetim kurallarının ortak tanımları (boş değer, ıslak, resim olarak yapıştırılmamış...). */
  definitions?: Record<string, string>;
  /** PDF iç yapı incelemesinin bulguları; model kararına kanıt olarak eklenir. */
  evidence?: string[];
}

export interface DocumentReviewResult {
  findings: { itemId: string; status: Exclude<FindingStatus, 'uygulanmaz'>; message?: string }[];
  /** Belgeden okunan alanlar (komisyon ekranında gösterilir). */
  extracted?: Record<string, unknown>;
}

export interface LogbookSummaryInput {
  /** pdftotext çıktısı; taranmış defterde boş olabilir. */
  text: string;
  /** Metin yoksa ilk sayfaların görüntüleri. */
  images: DocumentImage[];
  ctx: LogbookContext;
  /** Kural denetiminin bulduğu uyarılar (AI tekrar etmesin, bağlam olsun diye). */
  ruleWarnings: string[];
}

export interface EvaluationReviewInput {
  images: DocumentImage[];
  /** PDF'in metni (varsa). */
  text: string;
  ctx: LogbookContext;
}

export interface EvaluationReviewResult {
  extract: EvaluationExtract;
  concerns: string[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type SampleKind = 'ek1' | 'ek1a' | 'ek3' | 'defter' | 'sicil' | 'diger';

export interface TemplateField {
  label: string;
  sample: string;
}

export interface TemplateStructure {
  title: string;
  headings: string[];
  fields: TemplateField[];
  paragraphs: string[];
}

export interface TemplateExtractInput {
  kind: SampleKind;
  text: string;
}

/**
 * LLM sağlayıcı soyutlaması. Evren, OpenAI ya da yerel bir model bu arayüzü
 * uygulayarak değiştirilebilir; uygulama kodu sağlayıcıyı bilmez.
 */
export interface LlmProvider {
  readonly name: string;
  readonly visionModel: string;
  /** Metin işlerinde (defter özeti, sohbet) kullanılan model. */
  readonly textModel: string;
  reviewDocument(input: DocumentReviewInput): Promise<DocumentReviewResult>;
  /** Staj defterini özetler ve dikkat edilecek noktaları yazar; kabul/ret önermez. */
  summarizeLogbook(input: LogbookSummaryInput): Promise<LogbookAiSummary>;
  /**
   * Taranmış / telefonla çekilmiş sayfaların metnini çıkarır (her sayfa "=== Sayfa N ===" ile ayrılır).
   * Okuma yapamayan sağlayıcı boş metin döndürür.
   */
  transcribePages(images: DocumentImage[], firstPageNo: number): Promise<string>;
  /** İşyerinin doldurduğu sicil fişini okur; karar vermez. */
  reviewEvaluationForm(input: EvaluationReviewInput): Promise<EvaluationReviewResult>;
  /** Kişisel bilgilerden arındırılmış örnek belge metninden yalnız yapı ve sahte değerleri çıkarır. */
  extractTemplate(input: TemplateExtractInput): Promise<TemplateStructure>;
  chat(messages: ChatMessage[]): Promise<string>;
}
