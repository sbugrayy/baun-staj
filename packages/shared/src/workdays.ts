import { addDays, type IsoDate, weekday } from './dates.js';
import type { Holiday } from './holidays.js';

export const STAJ_GUN_SAYISI = 20;
export const STAJ_EN_AZ_GUN = 10;

export interface WorkdayOptions {
  /** İşletme Cumartesi çalışıyorsa true. */
  saturday: boolean;
  holidays: Holiday[];
  /**
   * Dönem içi stajda yalnız seçilen günler sayılır (1=Pzt ... 6=Cmt).
   * Verilmezse Pzt–Cuma (+ Cumartesi) sayılır.
   */
  selectedWeekdays?: number[];
}

export interface WorkdayResult {
  count: number;
  /** Aralıkta kalan ve sayılması gereken güne denk gelen resmi tatiller. */
  skippedHolidays: Holiday[];
}

function isCountedWeekday(d: IsoDate, opts: WorkdayOptions): boolean {
  const wd = weekday(d);
  if (wd === 0) return false; // Pazar hiçbir zaman sayılmaz
  if (opts.selectedWeekdays) return opts.selectedWeekdays.includes(wd);
  if (wd === 6) return opts.saturday;
  return true;
}

/** [start, end] aralığındaki (iki uç dahil) iş günlerini sayar. */
export function countWorkdays(start: IsoDate, end: IsoDate, opts: WorkdayOptions): WorkdayResult {
  if (end < start) return { count: 0, skippedHolidays: [] };
  const holidayMap = new Map(opts.holidays.map((h) => [h.date, h]));
  let count = 0;
  const skippedHolidays: Holiday[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!isCountedWeekday(d, opts)) continue;
    const h = holidayMap.get(d);
    if (h) {
      skippedHolidays.push(h);
      continue;
    }
    count++;
  }
  return { count, skippedHolidays };
}

/** Başlangıçtan itibaren `days` iş günü dolduğunda biten tarihi döndürür. */
export function computeEndDate(start: IsoDate, days: number, opts: WorkdayOptions): IsoDate {
  if (days <= 0) throw new Error('Gün sayısı pozitif olmalı');
  const holidaySet = new Set(opts.holidays.map((h) => h.date));
  let counted = 0;
  let d = start;
  // Güvenlik için üst sınır: 2 yıl
  for (let i = 0; i < 730; i++, d = addDays(d, 1)) {
    if (isCountedWeekday(d, opts) && !holidaySet.has(d)) {
      counted++;
      if (counted === days) return d;
    }
  }
  throw new Error('Bitiş tarihi hesaplanamadı');
}

/**
 * Staj başlangıcı uygun mu? Pazartesi ise uygundur. Pazartesi resmi tatilse
 * o haftanın ilk iş günü de kabul edilir.
 */
export function isValidStartDay(start: IsoDate, holidays: Holiday[]): boolean {
  const wd = weekday(start);
  if (wd === 1) return true;
  if (wd === 0) return false;
  const holidaySet = new Set(holidays.map((h) => h.date));
  // O haftanın Pazartesi'sinden başlangıca kadar tüm günler tatilse kabul
  const monday = addDays(start, 1 - wd);
  for (let d = monday; d < start; d = addDays(d, 1)) {
    if (!holidaySet.has(d)) return false;
  }
  return !holidaySet.has(start);
}

/** [start, end] aralığında sayılması gereken iş günlerini (tarih listesi) döndürür. */
export function listWorkdays(start: IsoDate, end: IsoDate, opts: WorkdayOptions): IsoDate[] {
  const holidaySet = new Set(opts.holidays.map((h) => h.date));
  const days: IsoDate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (isCountedWeekday(d, opts) && !holidaySet.has(d)) days.push(d);
  }
  return days;
}
