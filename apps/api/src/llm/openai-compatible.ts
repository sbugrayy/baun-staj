import { z } from 'zod';
import type { LogbookAiSummary } from '@baun-staj/shared';
import { documentReviewSystemPrompt, documentReviewUserPrompt, extractJson, logbookSystemPrompt, logbookUserPrompt } from './prompts.js';
import type { ChatMessage, DocumentReviewInput, DocumentReviewResult, LlmProvider, LogbookSummaryInput } from './types.js';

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

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey: string;
  visionModel: string;
  textModel: string;
  timeoutMs: number;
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

  private async complete(model: string, messages: unknown[], json: boolean): Promise<string> {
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
      signal: AbortSignal.timeout(this.opts.timeoutMs),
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
          ...input.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}` } })),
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

  async chat(messages: ChatMessage[]): Promise<string> {
    return this.complete(this.textModel, messages, false);
  }
}
