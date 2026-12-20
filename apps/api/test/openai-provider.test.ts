import { describe, expect, it } from 'vitest';
import { loadChecklist } from '../src/checklist/load.js';
import { OpenAiCompatibleProvider } from '../src/llm/openai-compatible.js';

describe('OpenAiCompatibleProvider', () => {
  it('chat/completions isteğini görüntüyle gönderir ve JSON yanıtı çözer', async () => {
    let captured: { url: string; body: any; auth: string } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      captured = { url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).authorization! };
      const content = '```json\n{"findings":[{"itemId":"M25","status":"gecti"}],"extracted":{"dokuman_no":"KDYS.FR.0296"}}\n```';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new OpenAiCompatibleProvider({ baseUrl: 'https://llm.example/v1/', apiKey: 'k', visionModel: 'vl', textModel: 't', timeoutMs: 1000, fetchImpl });
    const item = loadChecklist().items.find((i) => i.id === 'M25')!;
    const checklist = loadChecklist();
    const res = await p.reviewDocument({
      kind: 'ek1',
      images: [{ mimeType: 'image/png', base64: 'AAAA' }],
      items: [item],
      formContext: {},
      fields: { onay_tarihi: 'Öğrencinin onayı kısmındaki tarih' },
      definitions: checklist.definitions,
      evidence: ['PDF taranmış: 1/1 sayfa tarama resmi taşıyor.'],
    });
    expect(res.extracted).toEqual({ dokuman_no: 'KDYS.FR.0296' });
    const prompt: string = captured!.body.messages[1].content[0].text;
    expect(prompt).toContain('M25 (madde 25)');
    expect(prompt).toContain('Revizyon No 01');
    expect(prompt).toContain('onay_tarihi');
    expect(prompt).toContain('islak:');
    expect(prompt).toContain('PDF taranmış');
    expect(res.findings[0]).toEqual({ itemId: 'M25', status: 'gecti' });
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

  it('defter özetinde metin varsa metin modelini, taranmışsa görüntü modelini kullanır', async () => {
    const bodies: any[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const content = JSON.stringify({ summary: 'Özet.', topics: ['API'], technologies: ['Go', 7, ''], concerns: [] });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new OpenAiCompatibleProvider({ baseUrl: 'https://x/v1', apiKey: 'k', visionModel: 'vl', textModel: 't', timeoutMs: 1000, fetchImpl });
    const ctx = { fullName: 'A B', studentNo: '1', companyName: 'C', startDate: '2026-08-03', endDate: '2026-08-28', declaredDays: 20, saturdayIncluded: false };
    const r = await p.summarizeLogbook({ text: '03.08.2026 iş', images: [], ctx, ruleWarnings: ['Eksik gün'] });
    expect(r).toEqual({ summary: 'Özet.', topics: ['API'], technologies: ['Go'], concerns: [] });
    expect(bodies[0].model).toBe('t');
    expect(bodies[0].messages[0].content).toContain('ASLA kabul veya reddetmezsin');
    expect(bodies[0].messages[1].content).toContain('Eksik gün');
    await p.summarizeLogbook({ text: ' ', images: [{ mimeType: 'image/png', base64: 'BBBB' }], ctx, ruleWarnings: [] });
    expect(bodies[1].model).toBe('vl');
    expect(bodies[1].messages[1].content[1].image_url.url).toBe('data:image/png;base64,BBBB');
  });

  it('sayfaları okur ve sicil fişi alanlarını güvenli biçimde ayrıştırır', async () => {
    const bodies: any[] = [];
    const answers = [
      '=== Sayfa 3 ===\nTarih: 06.07.2026',
      JSON.stringify({ extract: { studentNo: '202113709001', attendedDays: '19', startDate: '06.07.2026', overallResult: 'BAŞARILI', hasStamp: true }, concerns: ['Silinti var', 3] }),
    ];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ choices: [{ message: { content: answers.shift() } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const p = new OpenAiCompatibleProvider({ baseUrl: 'https://x/v1', apiKey: 'k', visionModel: 'vl', textModel: 't', timeoutMs: 1000, fetchImpl });
    const img = { mimeType: 'image/jpeg' as const, base64: 'CC' };
    expect(await p.transcribePages([img, img], 3)).toContain('Sayfa 3');
    expect(bodies[0].model).toBe('vl');
    expect(bodies[0].messages[1].content[0].text).toContain('3, 4');
    const ctx = { fullName: 'A B', studentNo: '1', companyName: 'C', startDate: '2026-07-06', endDate: '2026-07-31', declaredDays: 19, saturdayIncluded: false };
    const r = await p.reviewEvaluationForm({ images: [img], text: '', ctx });
    expect(r.extract).toEqual({
      studentName: null, studentNo: '202113709001', companyName: null, startDate: null, endDate: null,
      attendedDays: 19, absentDays: null, overallResult: 'olumlu', hasSignature: null, hasStamp: true,
    });
    expect(r.concerns).toEqual(['Silinti var']);
  });
  it('belge çağrılarında uzun, sohbette kısa zaman aşımı kullanır', async () => {
    const realTimeout = AbortSignal.timeout;
    const used: number[] = [];
    AbortSignal.timeout = ((ms: number) => {
      used.push(ms);
      return realTimeout.call(AbortSignal, ms);
    }) as typeof AbortSignal.timeout;
    try {
      const fetchImpl = (async () => {
        const content = JSON.stringify({ summary: 'Özet.', topics: [], technologies: [], concerns: [] });
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
      }) as unknown as typeof fetch;
      const p = new OpenAiCompatibleProvider({ baseUrl: 'https://x/v1', apiKey: 'k', visionModel: 'vl', textModel: 't', timeoutMs: 1000, documentTimeoutMs: 5000, fetchImpl });
      const ctx = { fullName: 'A B', studentNo: '1', companyName: 'C', startDate: '2026-08-03', endDate: '2026-08-28', declaredDays: 20, saturdayIncluded: false };
      await p.summarizeLogbook({ text: '03.08.2026 iş', images: [], ctx, ruleWarnings: [] });
      await p.chat([{ role: 'user', content: 'merhaba' }]);
      expect(used).toEqual([5000, 1000]);
    } finally {
      AbortSignal.timeout = realTimeout;
    }
  });
});
