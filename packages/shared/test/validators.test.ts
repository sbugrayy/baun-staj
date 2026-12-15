import { describe, expect, it } from 'vitest';
import { isValidIban, isValidTckn, isValidVkn, normalizeTrMobile, parseTrDate } from '../src/index.js';

describe('validators', () => {
  it('TCKN', () => {
    expect(isValidTckn('10000000146')).toBe(true);
    expect(isValidTckn('10000000147')).toBe(false);
    expect(isValidTckn('01234567890')).toBe(false);
  });
  it('telefon', () => {
    expect(normalizeTrMobile('0532 123 45 67')).toBe('05321234567');
    expect(normalizeTrMobile('+90 532 123 4567')).toBe('05321234567');
    expect(normalizeTrMobile('0212 123 45 67')).toBeNull();
  });
  it('IBAN', () => {
    expect(isValidIban('TR33 0006 1005 1978 6457 8413 26')).toBe(true);
    expect(isValidIban('TR33 0006 1005 1978 6457 8413 27')).toBe(false);
  });
  it('VKN', () => {
    expect(isValidVkn('1234567890')).toBe(true);
    expect(isValidVkn('1234567891')).toBe(false);
    expect(isValidVkn('12345')).toBe(false);
  });
  it('tarih çözümleme', () => {
    expect(parseTrDate('06.07.2026')).toBe('2026-07-06');
    expect(parseTrDate('31.02.2026')).toBeNull();
  });
});
