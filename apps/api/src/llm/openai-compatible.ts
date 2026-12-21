import { z } from 'zod';
import { foldTr, type LogbookAiSummary } from '@baun-staj/shared';
import {
  documentReviewSystemPrompt,
  documentReviewUserPrompt,
  evaluationSystemPrompt,
  evaluationUserPrompt,
  extractJson,
  logbookSystemPrompt,
  logbookUserPrompt,
  templateExtractSystemPrompt,
  templateExtractUserPrompt,
  transcribeSystemPrompt,
} from './prompts.js';
import type {
  ChatMessage,
  DocumentImage,
  DocumentReviewInput,
  DocumentReviewResult,
  EvaluationReviewInput,
  EvaluationReviewResult,
  LlmProvider,
  LogbookSummaryInput,
  TemplateExtractInput,
  TemplateStructure,
} from './types.js';

const reviewSchema = z.object({
  extracted: z.record(z.unknown()).optional(),
  findings: z.array(
    z.object({
      itemId: z.string(),
      status: z.enum(['gecti', 'hata', 'kontrol_edilemedi']),
      message: z.string().optional(),
    }),
  ),
});

const strList = (max: number) =>
  z
    .array(z.unknown())
    .default([])
    .transform((a) => a.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()).slice(0, max));

const logbookSchema = z.object({
  summary: z.string().trim().min(1),
  topics: strList(8),
  technologies: strList(12),
  concerns: strList(6),
});

const isoOrNull = z
  .unknown()
  .transform((v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null));
const strOrNull = z.unknown().transform((v) => (typeof v === 'string' && v.trim() ? v.trim() : null));
const intOrNull = z.unknown().transform((v) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 400 ? n : null;
});
const boolOrNull = z.unknown().transform((v) => (typeof v === 'boolean' ? v : null));

const evaluationSchema = z.object({
  extract: z.object({
    studentName: strOrNull,
    studentNo: strOrNull,
    companyName: strOrNull,
    startDate: isoOrNull,
    endDate: isoOrNull,
    attendedDays: intOrNull,
    absentDays: intOrNull,
    overallResult: z.unknown().transform((v) => {
      const t = typeof v === 'string' ? foldTr(v).trim() : '';
      if (/^(olumsuz|basarisiz|kaldi)/.test(t)) return 'olumsuz' as const;
      if (/^(olumlu|basarili|gecti)/.test(t)) return 'olumlu' as const;
      return null;
    }),
    hasSignature: boolOrNull,
    hasStamp: boolOrNull,
  }),
  concerns: strList(6),
});

const clampText = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 400) : '');

const clampedStrList = (max: number) =>
  z
    .unknown()
    .transform((raw) => (Array.isArray(raw) ? raw : []))
    .transform((arr) => arr.map(clampText).filter((s) => s.length > 0).slice(0, max));

const templateFieldList = z
  .unknown()
  .transform((raw) => (Array.isArray(raw) ? raw : []))
  .transform((arr) =>
    arr
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const rec = item as Record<string, unknown>;
        const label = clampText(rec.label);
        if (!label) return null;
        const sample = clampText(rec.sample) || 'Örnek değer';
        return { label, sample };
      })
      .filter((x): x is { label: string; sample: string } => x !== null)
      .slice(0, 80),
  );

const templateStructureSchema = z.object({
  title: z.unknown().transform((v) => clampText(v) || 'Örnek Staj Belgesi'),
  headings: clampedStrList(40),
  fields: templateFieldList,
  paragraphs: clampedStrList(30),
});

const imageParts = (images: DocumentImage[]) =>
  images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}` } }));

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  visionModel: string;
  textModel: string;
  timeoutMs: number;
  /** Belge okuyan çağrılar için; verilmezse timeoutMs. */
  documentTimeoutMs?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * OpenAI Chat Completions uyumlu sağlayıcı. Evren LLM API'si OpenAI uyumlu
 * olduğu için doğrudan bununla kullanılır; başka bir uyumlu sağlayıcıya geçmek
 * için yalnızca LLM_BASE_URL ve model adları değişir.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible';
  readonly visionModel: string;
  readonly textModel: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OpenAiCompatibleOptions) {
    this.visionModel = opts.visionModel;
    this.textModel = opts.textModel || opts.visionModel;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async complete(model: string, messages: unknown[], json: boolean, long = true): Promise<string> {
    const timeoutMs = long ? (this.opts.documentTimeoutMs ?? this.opts.timeoutMs) : this.opts.timeoutMs;
    const res = await this.fetchImpl(`${this.opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.opts.apiKey}` },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        max_tokens: this.opts.maxTokens ?? 4096,
        ...(json && this.opts.jsonMode !== false ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`LLM isteği başarısız: HTTP ${res.status} ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('LLM yanıtı boş');
    return content;
  }

  async reviewDocument(input: DocumentReviewInput): Promise<DocumentReviewResult> {
    const content: unknown[] = [{ type: 'text', text: documentReviewUserPrompt(input) }];
    for (const img of input.images) {
      content.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}` } });
    }
    const text = await this.complete(
      this.opts.visionModel,
      [
        { role: 'system', content: documentReviewSystemPrompt() },
        { role: 'user', content },
      ],
      true,
    );
    return reviewSchema.parse(extractJson(text));
  }

  async summarizeLogbook(input: LogbookSummaryInput): Promise<LogbookAiSummary> {
    const useImages = !input.text.trim() && input.images.length > 0;
    const user: unknown = useImages
      ? [
          { type: 'text', text: logbookUserPrompt(input) },
          ...imageParts(input.images),
        ]
      : logbookUserPrompt(input);
    const text = await this.complete(
      useImages ? this.visionModel : this.textModel,
      [
        { role: 'system', content: logbookSystemPrompt() },
        { role: 'user', content: user },
      ],
      true,
    );
    return logbookSchema.parse(extractJson(text));
  }

  async transcribePages(images: DocumentImage[], firstPageNo: number): Promise<string> {
    if (!images.length) return '';
    const pages = images.map((_, i) => firstPageNo + i).join(', ');
    return this.complete(
      this.visionModel,
      [
        { role: 'system', content: transcribeSystemPrompt() },
        { role: 'user', content: [{ type: 'text', text: `Sayfa numaraları sırasıyla: ${pages}.` }, ...imageParts(images)] },
      ],
      false,
    );
  }

  async reviewEvaluationForm(input: EvaluationReviewInput): Promise<EvaluationReviewResult> {
    const text = await this.complete(
      this.visionModel,
      [
        { role: 'system', content: evaluationSystemPrompt() },
        { role: 'user', content: [{ type: 'text', text: evaluationUserPrompt(input) }, ...imageParts(input.images)] },
      ],
      true,
    );
    return evaluationSchema.parse(extractJson(text)) as EvaluationReviewResult;
  }

  async extractTemplate(input: TemplateExtractInput): Promise<TemplateStructure> {
    const text = await this.complete(
      this.textModel,
      [
        { role: 'system', content: templateExtractSystemPrompt() },
        { role: 'user', content: templateExtractUserPrompt(input) },
      ],
      true,
    );
    return templateStructureSchema.parse(extractJson(text));
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    return this.complete(this.textModel, messages, false, false);
  }
}
