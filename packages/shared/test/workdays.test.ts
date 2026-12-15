import { describe, expect, it } from 'vitest';
import { computeEndDate, countWorkdays, DEFAULT_HOLIDAYS, isValidStartDay } from '../src/index.js';

const holidays = DEFAULT_HOLIDAYS;

describe('countWorkdays', () => {
  it('Pzt–Cuma 4 hafta = 20 gün (tatilsiz aralık)', () => {
    // 2026-06-29 Pazartesi .. 2026-07-24 Cuma, arada 15 Temmuz var
    const r = countWorkdays('2026-08-03', '2026-08-28', { saturday: false, holidays });
    expect(r.count).toBe(20);
    expect(r.skippedHolidays).toEqual([]);
  });

  it('15 Temmuz hiç sayılmaz', () => {
    const r = countWorkdays('2026-07-06', '2026-07-31', { saturday: false, holidays });
    expect(r.count).toBe(19);
    expect(r.skippedHolidays.map((h) => h.date)).toEqual(['2026-07-15']);
  });

  it('Cumartesi çalışılıyorsa sayılır, Pazar hiç sayılmaz', () => {
    const r = countWorkdays('2026-08-03', '2026-08-09', { saturday: true, holidays });
    expect(r.count).toBe(6);
  });

  it('arife normal iş günüdür (yarım gün kuralı yok)', () => {
    // 2026-05-26 Salı Kurban Bayramı arifesi
    const r = countWorkdays('2026-05-25', '2026-05-26', { saturday: false, holidays });
    expect(r.count).toBe(2);
  });

  it('dönem içi stajda yalnız seçilen günler sayılır', () => {
    const r = countWorkdays('2026-10-05', '2026-10-18', {
      saturday: false,
      holidays,
      selectedWeekdays: [1, 3, 5],
    });
    expect(r.count).toBe(6);
  });
});

describe('computeEndDate', () => {
  it('15 Temmuz kapsayan stajda bitiş bir gün kayar', () => {
    expect(computeEndDate('2026-07-06', 20, { saturday: false, holidays })).toBe('2026-08-03');
  });
});

describe('isValidStartDay', () => {
  it('Pazartesi geçerli', () => expect(isValidStartDay('2026-07-06', holidays)).toBe(true));
  it('Çarşamba geçersiz', () => expect(isValidStartDay('2026-07-08', holidays)).toBe(false));
  it('Pazartesi tatilse Salı geçerli', () => {
    // 2027-05-17 Pazartesi Kurban Bayramı, 18 ve 19 da tatil -> ilk iş günü 20 Mayıs Perşembe
    expect(isValidStartDay('2027-05-20', holidays)).toBe(true);
    expect(isValidStartDay('2027-05-18', holidays)).toBe(false);
  });
});
