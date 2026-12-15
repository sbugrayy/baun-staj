import { describe, expect, it } from 'vitest';
import { loadChecklist } from '../src/checklist/load.js';
import { OpenAiCompatibleProvider } from '../src/llm/openai-compatible.js';

describe('OpenAiCompatibleProvider', () => {
  it('chat/completions isteğini görüntüyle gönderir ve JSON yanıtı çözer', async () => {
    let captured: { url: string; body: any; auth: string } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      captured = { url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).authorization! };
      const content = '```json\n{"findings":[{"itemId":"G03","status":"gecti"}],"extracted":{"dokuman_no":"KDYS.FR.0296"}}\n```';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new OpenAiCompatibleProvider({ baseUrl: 'https://llm.example/v1/', apiKey: 'k', visionModel: 'vl', textModel: 't', timeoutMs: 1000, fetchImpl });
    const item = loadChecklist().items.find((i) => i.id === 'G03')!;
    const res = await p.reviewDocument({ kind: 'ek1', images: [{ mimeType: 'image/png', base64: 'AAAA' }], items: [item], formContext: {} });
    expect(res.findings[0]).toEqual({ itemId: 'G03', status: 'gecti' });
    expect(captured!.url).toBe('https://llm.example/v1/chat/completions');
    expect(captured!.auth).toBe('Bearer k');
    expect(captured!.body.model).toBe('vl');
    expect(captured!.body.messages[1].content[1].image_url.url).toBe('data:image/png;base64,AAAA');
  });

  it('HTTP hatasını anlaşılır biçimde yükseltir', async () => {
    const fetchImpl = (async () => new Response('quota', { status: 429 })) as unknown as typeof fetch;
    const p = new OpenAiCompatibleProvider({ baseUrl: 'https://x/v1', apiKey: 'k', visionModel: 'vl', textModel: '', timeoutMs: 1000, fetchImpl });
    await expect(p.chat([{ role: 'user', content: 'merhaba' }])).rejects.toThrow('HTTP 429');
  });
});
