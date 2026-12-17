import { describe, expect, it } from 'vitest';
import { EVRAK } from '../src/evrak.js';

describe('evrak listesi', () => {
  it('kodlar tekil, bağlantılar https ve KDYS formlarında doküman numarası var', () => {
    expect(new Set(EVRAK.map((e) => e.code)).size).toBe(EVRAK.length);
    for (const e of EVRAK) {
      if (e.url) expect(e.url).toMatch(/^https:\/\/[\w.-]+\.balikesir\.edu\.tr\//);
      if (e.format === 'kdys') expect(e.docNo).toMatch(/^KDYS\.FR\.\d{4}$/);
    }
  });

  it('güncel şablon kodları kontrol listesindekilerle aynı', () => {
    const codes = Object.fromEntries(EVRAK.filter((e) => e.docNo?.startsWith('KDYS')).map((e) => [e.code, e.docNo]));
    expect(codes).toEqual({ 'EK-1': 'KDYS.FR.0296', 'EK-1A': 'KDYS.FR.0297', 'EK-2': 'KDYS.FR.0298' });
  });
});
