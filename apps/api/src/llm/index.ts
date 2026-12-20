import type { Config } from '../config.js';
import { MockProvider } from './mock.js';
import { OpenAiCompatibleProvider } from './openai-compatible.js';
import type { LlmProvider } from './types.js';

export type { LlmProvider } from './types.js';

export function createLlmProvider(cfg: Config): LlmProvider {
  if (cfg.LLM_PROVIDER === 'openai') {
    if (!cfg.LLM_VISION_MODEL) throw new Error('LLM_VISION_MODEL ayarlanmalı');
    return new OpenAiCompatibleProvider({
      baseUrl: cfg.LLM_BASE_URL,
      apiKey: cfg.LLM_API_KEY!,
      visionModel: cfg.LLM_VISION_MODEL,
      textModel: cfg.LLM_TEXT_MODEL,
      timeoutMs: cfg.LLM_TIMEOUT_MS,
      documentTimeoutMs: cfg.LLM_DOCUMENT_TIMEOUT_MS,
      maxTokens: cfg.LLM_MAX_TOKENS,
      jsonMode: cfg.LLM_JSON_MODE,
    });
  }
  return new MockProvider();
}
