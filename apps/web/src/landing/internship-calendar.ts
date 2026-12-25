import { addDays, computeEndDate, DEFAULT_HOLIDAYS, type IsoDate, isValidIso, isValidStartDay, STAJ_GUN_SAYISI, weekday } from '@baun-staj/shared';

/** Açılış sayfasındaki takvim: 20 iş gününün hangi günlere düştüğü. Kuralların kendisi packages/shared/workdays'tedir. */

export type DayKind = 'is' | 'tatil' | 'sayilmaz' | 'disarida';

export interface CalendarDay {
  date: IsoDate;
  kind: DayKind;
  /** Kaçıncı iş günü (yalnız 'is'). */
  nth?: number;
  holiday?: string;
}

export interface InternshipCalendar {
  start: IsoDate;
  end: IsoDate;
  /** Pazartesi ile başlayan tam haftalar. */
  days: CalendarDay[];
  skipped: { date: IsoDate; name: string }[];
}

const LAST_YEAR = Number(DEFAULT_HOLIDAYS.at(-1)!.date.slice(0, 4));

/** Bir sonraki yaz stajı için örnek başlangıç: Temmuz'un ilk Pazartesi'si. */
export function defaultStart(today = new Date()): IsoDate {
  const year = Math.min(LAST_YEAR, today.getFullYear() + (today.getMonth() >= 6 ? 1 : 0));
  let d: IsoDate = `${year}-07-01`;
  while (weekday(d) !== 1) d = addDays(d, 1);
  return d;
}

/** Seçilen başlangıç hesaplanamıyorsa nedenini döndürür. */
export function startProblem(start: string): string | null {
  if (!isValidIso(start)) return 'Başlangıç tarihini seçin.';
  if (start < DEFAULT_HOLIDAYS[0]!.date || start > `${LAST_YEAR}-10-31`) return `Resmi tatil listesi ${LAST_YEAR} yazına kadar hazır; bu aralıkta bir tarih seçin.`;
  if (!isValidStartDay(start, DEFAULT_HOLIDAYS)) return 'Staj Pazartesi başlar. Pazartesi resmi tatilse o haftanın ilk iş günü seçilir.';
  return null;
}

export function buildCalendar(start: IsoDate, saturday: boolean): InternshipCalendar {
  const end = computeEndDate(start, STAJ_GUN_SAYISI, { saturday, holidays: DEFAULT_HOLIDAYS });
  const holidays = new Map(DEFAULT_HOLIDAYS.map((h) => [h.date, h.name]));
  const first = addDays(start, 1 - weekday(start));
  const days: CalendarDay[] = [];
  const skipped: InternshipCalendar['skipped'] = [];
  let nth = 0;
  for (let d = first; d <= end || days.length % 7 !== 0; d = addDays(d, 1)) {
    const wd = weekday(d);
    const holiday = holidays.get(d);
    const weekend = wd === 0 || (wd === 6 && !saturday);
    if (d < start || d > end) days.push({ date: d, kind: 'disarida' });
    else if (holiday && !weekend) {
      days.push({ date: d, kind: 'tatil', holiday });
      skipped.push({ date: d, name: holiday });
    } else if (weekend) days.push({ date: d, kind: 'sayilmaz' });
    else days.push({ date: d, kind: 'is', nth: ++nth });
  }
  return { start, end, days, skipped };
}
