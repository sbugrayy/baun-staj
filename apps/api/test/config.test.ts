import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('CRLF ve boşlukları temizler, boş değeri varsayılana bırakır', () => {
    const cfg = loadConfig({ LLM_PROVIDER: 'openai\r', LLM_API_KEY: ' evren_llm_abc\r', HTTP_PORT: '', PORT: '\r' } as NodeJS.ProcessEnv);
    expect(cfg.LLM_PROVIDER).toBe('openai');
    expect(cfg.LLM_API_KEY).toBe('evren_llm_abc');
    expect(cfg.PORT).toBe(3000);
  });
});
