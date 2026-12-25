import { type IsoDate, isValidIso, trDate, weekday } from './dates.js';
import type { Holiday } from './holidays.js';
import { listWorkdays } from './workdays.js';

/**
 * Staj defteri kural denetimi. Defterin metninden günlük kayıtları (tarih başlıklı bölümler)
 * çıkarır, staj tarihleriyle karşılaştırır ve komisyon için UYARI üretir.
 * Defteri kabul ya da reddetmez: son karar ve kabul edilen gün sayısı komisyonundur.
 */

export const LOGBOOK_STATUSES = ['komisyon_bekliyor', 'duzeltme_istendi', 'kabul', 'ret'] as const;
export type LogbookStatus = (typeof LOGBOOK_STATUSES)[number];

export const LOGBOOK_STATUS_LABELS: Record<LogbookStatus, string> = {
  komisyon_bekliyor: 'Komisyon incelemesi bekliyor',
  duzeltme_istendi: 'Defterde düzeltme istendi',
  kabul: 'Defter kabul edildi',
  ret: 'Defter reddedildi',
};

export const EVALUATION_FORM_CHANNELS = ['kapali_zarf', 'posta', 'eposta', 'elden'] as const;
export type EvaluationFormChannel = (typeof EVALUATION_FORM_CHANNELS)[number];
export const EVALUATION_FORM_CHANNEL_LABELS: Record<EvaluationFormChannel, string> = {
  kapali_zarf: 'Öğrenci kapalı zarfla teslim etti',
  posta: 'İşyerinden posta / kargo',
  eposta: 'İşyerinden e-posta',
  elden: 'Zarfsız / açık teslim',
};

/** Defter son teslim günü varsayılanı (AA-GG): 31 Ekim. Komisyon ayarlardan değiştirebilir. */
export const DEFAULT_LOGBOOK_DEADLINE = '10-31';

export function isValidMonthDay(mmdd: string): boolean {
  return /^\d{2}-\d{2}$/.test(mmdd) && isValidIso(`2024-${mmdd}`);
}

/**
 * Defterin son teslim tarihi: staj bitişinden sonraki (bitiş günü dahil) ilk AA-GG günü.
 * Ör. 2026 yazında biten staj → 31.10.2026; 15.12.2026'da biten dönem içi staj → 31.10.2027.
 * 29 Şubat seçilmişse artık olmayan yılda 28 Şubat kullanılır.
 */
export function logbookDeadline(endDate: IsoDate, mmdd: string = DEFAULT_LOGBOOK_DEADLINE): IsoDate {
  const at = (y: number) => {
    const d = `${y}-${mmdd}`;
    return isValidIso(d) ? d : `${y}-02-28`;
  };
  const y = Number(endDate.slice(0, 4));
  const d = at(y);
  return d >= endDate ? d : at(y + 1);
}

/** Onaylı bir stajın kapanış durumu (defter + sicil fişi). */
export type ClosingState =
  | 'baslamadi'
  | 'devam_ediyor'
  | 'defter_bekleniyor'
  | 'defter_suresi_gecti'
  | 'inceleniyor'
  | 'duzeltme_istendi'
  | 'sicil_bekleniyor'
  | 'tamamlandi'
  | 'defter_reddedildi';

export const CLOSING_STATE_LABELS: Record<ClosingState, string> = {
  baslamadi: 'Staj başlamadı',
  devam_ediyor: 'Staj sürüyor',
  defter_bekleniyor: 'Defter bekleniyor',
  defter_suresi_gecti: 'Defter teslim süresi geçti',
  inceleniyor: 'Defter komisyonda',
  duzeltme_istendi: 'Defterde düzeltme istendi',
  sicil_bekleniyor: 'Sicil fişi bekleniyor',
  tamamlandi: 'Tamamlandı',
  defter_reddedildi: 'Defter reddedildi',
};

export function closingState(
  endDate: string,
  today: string,
  logbook: LogbookStatus | null,
  hasEvaluation: boolean,
  deadlineMmdd: string = DEFAULT_LOGBOOK_DEADLINE,
  /** Verilirse başlamamış staj "sürüyor" yerine "başlamadı" görünür. */
  startDate?: string,
): ClosingState {
  if (logbook === 'ret') return 'defter_reddedildi';
  if (logbook === 'kabul') return hasEvaluation ? 'tamamlandi' : 'sicil_bekleniyor';
  if (logbook === 'duzeltme_istendi') return 'duzeltme_istendi';
  if (logbook === 'komisyon_bekliyor') return 'inceleniyor';
  if (startDate && startDate > today) return 'baslamadi';
  if (endDate > today) return 'devam_ediyor';
  return today > logbookDeadline(endDate, deadlineMmdd) ? 'defter_suresi_gecti' : 'defter_bekleniyor';
}

export interface LogbookEntry {
  date: IsoDate;
  text: string;
  words: number;
}

export type LogbookWarningSeverity = 'uyari' | 'bilgi';

export interface LogbookWarning {
  code: string;
  severity: LogbookWarningSeverity;
  title: string;
  message: string;
  dates?: IsoDate[];
  /** İlgili başka başvurular (yalnız komisyon ekranında bağlantı olarak gösterilir). */
  related?: string[];
}

export interface LogbookAnalysis {
  textChars: number;
  pageCount: number;
  /** Defterde bulunan günlük kayıtlar (tarih ve kelime sayısı). */
  entries: { date: IsoDate; words: number }[];
  /** Staj tarihlerine göre kayıt beklenen iş günleri. */
  expectedDates: IsoDate[];
  missingDates: IsoDate[];
  outOfRangeDates: IsoDate[];
  offDayDates: IsoDate[];
  duplicateGroups: IsoDate[][];
  /** Aralık içinde, çalışılan güne denk gelen farklı kayıt günü sayısı. */
  validEntryDays: number;
  warnings: LogbookWarning[];
}

export interface LogbookContext {
  fullName: string;
  studentNo: string;
  companyName: string;
  startDate: IsoDate;
  endDate: IsoDate;
  declaredDays: number;
  saturdayIncluded: boolean;
  selectedWeekdays?: number[];
}

const MONTHS: Record<string, number> = {
  ocak: 1, subat: 2, mart: 3, nisan: 4, mayis: 5, haziran: 6,
  temmuz: 7, agustos: 8, eylul: 9, ekim: 10, kasim: 11, aralik: 12,
};

const FOLD: Record<string, string> = { ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', İ: 'i', I: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u' };

/** Türkçe harfleri ASCII'ye indirip küçük harfe çevirir (karşılaştırma için). */
export function foldTr(s: string): string {
  return s.replace(/[çÇğĞıİIöÖşŞüÜ]/g, (c) => FOLD[c]!).toLowerCase();
}

const NUMERIC_DATE = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})|(\d{4})-(\d{2})-(\d{2})/g;
const NAMED_DATE = /(\d{1,2})\s+(ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik)\s+(\d{4})/g;

interface DateHit {
  index: number;
  end: number;
  date: IsoDate;
  lineStart: boolean;
}

function iso(y: string | number, m: string | number, d: string | number): IsoDate | null {
  const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidIso(s) ? s : null;
}

/** Satır başındaki "Tarih:", "Gün 3 -" gibi etiketleri atlayarak tarihin satır başında olup olmadığına bakar. */
function atLineStart(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const prefix = foldTr(text.slice(lineStart, index)).trim();
  return prefix === '' || /^(tarih|gun|day)?\s*\d{0,2}\s*[:.\-–)]?\s*(tarih)?\s*[:.\-–]?$/.test(prefix) || /^(pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar)[\s,–-]*$/.test(prefix);
}

function findDates(text: string): DateHit[] {
  const hits: DateHit[] = [];
  for (const m of text.matchAll(NUMERIC_DATE)) {
    const d = m[3] ? iso(m[3], m[2]!, m[1]!) : iso(m[4]!, m[5]!, m[6]!);
    if (d) hits.push({ index: m.index!, end: m.index! + m[0].length, date: d, lineStart: atLineStart(text, m.index!) });
  }
  // Ay adlı tarihler: katlanmış metinde arar; katlama uzunluğu değiştirmediği için konumlar aynıdır.
  const folded = foldTr(text);
  for (const m of folded.matchAll(NAMED_DATE)) {
    const d = iso(m[3]!, MONTHS[m[2]!]!, m[1]!);
    if (d) hits.push({ index: m.index!, end: m.index! + m[0].length, date: d, lineStart: atLineStart(text, m.index!) });
  }
  return hits.sort((a, b) => a.index - b.index);
}

const wordCount = (s: string) => (s.match(/[\p{L}\p{N}]{2,}/gu) ?? []).length;

/**
 * Metni tarih başlıklarına göre günlük kayıtlara böler. Satır başındaki tarihler başlık sayılır;
 * hiç yoksa metindeki tüm tarihler kullanılır. Aynı tarih birden çok kez geçerse metinler birleşir.
 */
export function extractEntries(text: string): LogbookEntry[] {
  const all = findDates(text);
  const heads = all.some((h) => h.lineStart) ? all.filter((h) => h.lineStart) : all;
  const byDate = new Map<IsoDate, string>();
  heads.forEach((h, i) => {
    const next = heads[i + 1]?.index ?? text.length;
    const body = text.slice(h.end, next).replace(/\f/g, ' ').trim();
    byDate.set(h.date, [byDate.get(h.date), body].filter(Boolean).join('\n'));
  });
  return [...byDate.entries()]
    .map(([date, t]) => ({ date, text: t, words: wordCount(t) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

function wordSet(s: string): Set<string> {
  return new Set(foldTr(s).match(/[a-z0-9]{3,}/g) ?? []);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

/** Şablon atıldıktan sonra kalan metin için eşik: gerçek kopya ~0,65, farklı günler en çok ~0,3 çıkıyor. */
const OWN_THRESHOLD = 0.6;
const WEEKDAYS = ['pazartesi', 'sali', 'carsamba', 'persembe', 'cuma', 'cumartesi', 'pazar'];

/**
 * Sayfa şablonunu (antet, kaşe, dipnot) atar: kayıtların en az yarısında geçen kelimeler ve gün adları. Kaşe metni
 * sayfadan sayfaya farklı bölünebildiği için şablon kalınca aynı iki günün benzerliği eşiğin altına düşebiliyor.
 */
function withoutTemplate(sets: Set<string>[]): Set<string>[] {
  const count = new Map<string, number>();
  for (const s of sets) for (const w of s) count.set(w, (count.get(w) ?? 0) + 1);
  return sets.map((s) => new Set([...s].filter((w) => count.get(w)! < sets.length / 2 && !WEEKDAYS.includes(w))));
}

/** Birbirinin neredeyse aynısı olan günlük kayıtları gruplar (kopyala-yapıştır şüphesi). */
export function duplicateGroups(entries: LogbookEntry[], threshold = 0.85, minWords = 8): IsoDate[][] {
  const eligible = entries.filter((e) => e.words >= minWords);
  const sets = eligible.map((e) => wordSet(e.text));
  // Az kayıtta neyin şablon olduğu anlaşılmaz
  const own = eligible.length >= 6 ? withoutTemplate(sets) : null;
  const same = (i: number, j: number) =>
    jaccard(sets[i]!, sets[j]!) >= threshold ||
    (!!own && Math.min(own[i]!.size, own[j]!.size) >= minWords && jaccard(own[i]!, own[j]!) >= OWN_THRESHOLD);
  const parent = eligible.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < eligible.length; i++)
    for (let j = i + 1; j < eligible.length; j++) if (same(i, j)) parent[find(j)] = find(i);
  const groups = new Map<number, IsoDate[]>();
  eligible.forEach((e, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), e.date]));
  return [...groups.values()].filter((g) => g.length > 1);
}

function listDates(dates: IsoDate[], max = 8): string {
  const shown = dates.slice(0, max).map(trDate).join(', ');
  return dates.length > max ? `${shown} ve ${dates.length - max} gün daha` : shown;
}

export interface AnalyzeLogbookInput {
  text: string;
  pageCount: number;
  ctx: LogbookContext;
  holidays: Holiday[];
}

/** Defter metnini staj bilgileriyle karşılaştırır; uyarılar komisyon içindir, karar vermez. */
export function analyzeLogbook({ text, pageCount, ctx, holidays }: AnalyzeLogbookInput): LogbookAnalysis {
  const opts = { saturday: ctx.saturdayIncluded, holidays, selectedWeekdays: ctx.selectedWeekdays };
  const expectedDates = listWorkdays(ctx.startDate, ctx.endDate, opts);
  const expected = new Set(expectedDates);
  const holidayMap = new Map(holidays.map((h) => [h.date, h.name]));
  const entries = text.trim().length >= 50 ? extractEntries(text) : [];
  const warnings: LogbookWarning[] = [];

  const outOfRangeDates = entries.filter((e) => e.date < ctx.startDate || e.date > ctx.endDate).map((e) => e.date);
  const inRange = entries.filter((e) => e.date >= ctx.startDate && e.date <= ctx.endDate);
  const offDayDates = inRange.filter((e) => !expected.has(e.date)).map((e) => e.date);
  const covered = new Set(inRange.filter((e) => expected.has(e.date)).map((e) => e.date));
  const missingDates = entries.length ? expectedDates.filter((d) => !covered.has(d)) : [];
  const dups = duplicateGroups(entries);

  if (text.trim().length < 50) {
    warnings.push({
      code: 'D01',
      severity: 'bilgi',
      title: 'Defterden metin okunamadı',
      message: 'PDF taranmış görüntü olabilir; tarih kontrolleri yapılamadı. AI sayfa görüntülerini okumaya çalıştı, komisyon günleri elle kontrol etmeli.',
    });
  } else if (entries.length === 0) {
    warnings.push({
      code: 'D02',
      severity: 'uyari',
      title: 'Günlük kayıt bulunamadı',
      message: 'Defterde tarih başlıklı günlük kayıt bulunamadı. Her çalışma günü için tarihli bir kayıt olmalı.',
    });
  }
  if (missingDates.length) {
    warnings.push({
      code: 'D03',
      severity: 'uyari',
      title: 'Kaydı olmayan iş günleri',
      message: `Staj tarihleri arasında ${missingDates.length} iş günü için defterde kayıt yok: ${listDates(missingDates)}.`,
      dates: missingDates,
    });
  }
  if (outOfRangeDates.length) {
    warnings.push({
      code: 'D04',
      severity: 'uyari',
      title: 'Staj tarihleri dışında kayıt',
      message: `Onaylı staj tarihleri (${trDate(ctx.startDate)} – ${trDate(ctx.endDate)}) dışında kalan kayıtlar var: ${listDates(outOfRangeDates)}.`,
      dates: outOfRangeDates,
    });
  }
  if (offDayDates.length) {
    const why = offDayDates.map((d) => {
      const h = holidayMap.get(d);
      if (h) return `${trDate(d)} (${h})`;
      if (weekday(d) === 0) return `${trDate(d)} (Pazar)`;
      if (weekday(d) === 6 && !ctx.saturdayIncluded) return `${trDate(d)} (Cumartesi, başvuruda dahil değil)`;
      return `${trDate(d)} (staj günü değil)`;
    });
    warnings.push({
      code: 'D05',
      severity: 'uyari',
      title: 'Çalışma günü sayılmayan tarihte kayıt',
      message: `Bu günler staj günü sayılmaz: ${why.slice(0, 8).join(', ')}${why.length > 8 ? ` ve ${why.length - 8} gün daha` : ''}.`,
      dates: offDayDates,
    });
  }
  if (entries.length && covered.size < ctx.declaredDays) {
    warnings.push({
      code: 'D06',
      severity: 'uyari',
      title: 'Kayıtlı gün sayısı eksik',
      message: `Başvuruda ${ctx.declaredDays} iş günü beyan edildi; defterde geçerli güne ait ${covered.size} günlük kayıt var.`,
    });
  }
  if (dups.length) {
    warnings.push({
      code: 'D07',
      severity: 'uyari',
      title: 'Birbirinin aynısı kayıtlar',
      message: `Şu günlerin içerikleri neredeyse aynı (kopyala-yapıştır olabilir): ${dups.map((g) => g.map(trDate).join(' = ')).join('; ')}.`,
      dates: dups.flat(),
    });
  }
  const short = entries.filter((e) => e.words < 12).map((e) => e.date);
  if (short.length) {
    warnings.push({
      code: 'D08',
      severity: 'bilgi',
      title: 'Çok kısa kayıtlar',
      message: `${short.length} günün kaydı 12 kelimeden kısa: ${listDates(short)}.`,
      dates: short,
    });
  }
  if (text.trim().length >= 50) {
    const folded = foldTr(text);
    const surname = foldTr(ctx.fullName).split(/\s+/).filter(Boolean).pop() ?? '';
    if (!folded.includes(ctx.studentNo) && !(surname && folded.includes(surname))) {
      warnings.push({
        code: 'D09',
        severity: 'bilgi',
        title: 'Öğrenci bilgisi bulunamadı',
        message: `Defterde öğrencinin adı soyadı (${ctx.fullName}) veya numarası (${ctx.studentNo}) geçmiyor; defterin bu öğrenciye ait olduğu kontrol edilmeli.`,
      });
    }
    const companyWords = foldTr(ctx.companyName)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !['ltd', 'sti', 'san', 'tic', 'anonim', 'sirketi', 'limited', 'teknolojileri'].includes(w));
    if (companyWords.length && !companyWords.some((w) => folded.includes(w))) {
      warnings.push({
        code: 'D10',
        severity: 'bilgi',
        title: 'İşyeri adı bulunamadı',
        message: `Defterde başvurudaki işyeri adı (${ctx.companyName}) geçmiyor.`,
      });
    }
  }

  return {
    textChars: text.trim().length,
    pageCount,
    entries: entries.map((e) => ({ date: e.date, words: e.words })),
    expectedDates,
    missingDates,
    outOfRangeDates,
    offDayDates,
    duplicateGroups: dups,
    validEntryDays: covered.size,
    warnings,
  };
}

/** AI'ın defter özeti. AI kabul/ret önermez; yalnız özetler ve dikkat edilecek noktaları yazar. */
export interface LogbookAiSummary {
  summary: string;
  topics: string[];
  technologies: string[];
  concerns: string[];
}

export interface LogbookReport {
  analysis: LogbookAnalysis;
  ai: LogbookAiSummary | null;
  /** AI çalışmadıysa nedeni (komisyon ekranında gösterilir). */
  aiError?: string;
  model: string;
  /** Metin yoksa AI'a sayfa görüntüleri gönderildi mi. */
  usedImages: boolean;
  /** Denetlenen metnin kaynağı: PDF'in kendi metni, AI'ın sayfa görüntülerinden okuduğu metin ya da hiçbiri. */
  textSource?: 'pdf' | 'ai_okuma' | 'yok';
  /** Görüntüden okunan sayfa sayısı (taranmış defter). */
  ocrPages?: number;
  createdAt: string;
}

/** Sicil fişinden AI'ın okuduğu alanlar (okuyamadığı alan null). */
export interface EvaluationExtract {
  studentName: string | null;
  studentNo: string | null;
  companyName: string | null;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  /** İşyerinin yazdığı devam edilen gün. */
  attendedDays: number | null;
  /** Devamsızlık günü (yazıyorsa). */
  absentDays: number | null;
  /** Genel değerlendirme: fişte yazan sonuç. */
  overallResult: 'olumlu' | 'olumsuz' | null;
  hasSignature: boolean | null;
  hasStamp: boolean | null;
}

export interface EvaluationWarning {
  code: string;
  severity: 'uyari' | 'bilgi';
  title: string;
  message: string;
}

export interface EvaluationReport {
  extract: EvaluationExtract | null;
  /** AI'ın kendi yazdığı dikkat noktaları. */
  concerns: string[];
  warnings: EvaluationWarning[];
  aiError?: string;
  model: string;
  createdAt: string;
}

/** Komisyonun açıp açmayacağına karar verdiği ek kurallar (Buğra onaylayınca açılır). */
export const OPTIONAL_RULES = {
  E_ISYERI_TARIH: 'Sicil fişindeki işyeri ve tarihler başvuruyla karşılaştırılır',
  E_OLUMSUZ_ONCELIK: 'Devamsızlık ya da olumsuz sonuç komisyona öncelikli uyarı olarak gider',
} as const;
export type OptionalRule = keyof typeof OPTIONAL_RULES;

const nameTokens = (s: string) => foldTr(s).split(/[^a-z]+/).filter((w) => w.length >= 2);

/**
 * AI'ın sicil fişinden okuduklarını onaylı başvuruyla karşılaştırır. Karar vermez; komisyona uyarı üretir.
 */
export function compareEvaluationForm(
  ex: EvaluationExtract,
  ctx: LogbookContext,
  rules: ReadonlySet<OptionalRule> = new Set(),
  extra: { logbookDays?: number | null; envelopeSealed?: boolean | null } = {},
): EvaluationWarning[] {
  const w: EvaluationWarning[] = [];
  if (extra.envelopeSealed === false) {
    w.push({ code: 'E10', severity: 'uyari', title: 'Zarf kapalı/mühürlü teslim alınmadı', message: 'Komisyon, sicil fişinin zarfının kapalı ve mühürlü olmadığını kaydetti; fişin işyerinden geldiği doğrulanmalı.' });
  }
  if (ex.studentNo && ex.studentNo.replace(/\D/g, '') !== ctx.studentNo) {
    w.push({ code: 'E01', severity: 'uyari', title: 'Öğrenci numarası uyuşmuyor', message: `Fişte ${ex.studentNo} yazıyor; başvurudaki numara ${ctx.studentNo}.` });
  } else if (ex.studentName) {
    const want = nameTokens(ctx.fullName);
    const got = new Set(nameTokens(ex.studentName));
    if (want.length && !want.every((t) => got.has(t))) {
      w.push({ code: 'E01', severity: 'uyari', title: 'Öğrenci adı uyuşmuyor', message: `Fişte "${ex.studentName}" yazıyor; başvurudaki ad "${ctx.fullName}".` });
    }
  }
  if (!ex.studentName && !ex.studentNo) {
    w.push({ code: 'E02', severity: 'uyari', title: 'Öğrenci bilgisi okunamadı', message: 'Fişte öğrencinin adı ya da numarası okunamadı; fişin bu öğrenciye ait olduğunu kontrol edin.' });
  }
  if (ex.hasSignature === false || ex.hasStamp === false) {
    const miss = [ex.hasSignature === false ? 'imza' : '', ex.hasStamp === false ? 'kaşe/mühür' : ''].filter(Boolean).join(' ve ');
    w.push({ code: 'E03', severity: 'uyari', title: 'İmza veya kaşe yok', message: `Fişte işyeri yetkilisinin ${miss} görünmüyor.` });
  }
  if (ex.attendedDays != null && ex.attendedDays < ctx.declaredDays) {
    w.push({ code: 'E04', severity: 'uyari', title: 'Devam günü eksik', message: `İşyeri ${ex.attendedDays} gün devam yazmış; başvuruda ${ctx.declaredDays} iş günü beyan edildi.` });
  }
  if (ex.attendedDays != null && extra.logbookDays != null && ex.attendedDays !== extra.logbookDays) {
    w.push({
      code: 'E09',
      severity: 'uyari',
      title: 'Defter ile sicil fişi gün sayısı farklı',
      message: `Sicil fişinde ${ex.attendedDays} gün devam yazıyor; defterde geçerli güne ait ${extra.logbookDays} günlük kayıt var.`,
    });
  }
  const priority = rules.has('E_OLUMSUZ_ONCELIK');
  if (ex.overallResult === 'olumsuz') {
    w.push({ code: 'E05', severity: 'uyari', title: priority ? 'ÖNCELİKLİ: İşyeri değerlendirmesi olumsuz' : 'İşyeri değerlendirmesi olumsuz', message: 'Fişteki genel değerlendirme olumsuz / başarısız.' });
  }
  if (priority && ex.absentDays != null && ex.absentDays > 0) {
    w.push({ code: 'E06', severity: 'uyari', title: 'ÖNCELİKLİ: Devamsızlık var', message: `Fişte ${ex.absentDays} gün devamsızlık yazıyor.` });
  }
  if (rules.has('E_ISYERI_TARIH')) {
    if (ex.companyName) {
      const words = foldTr(ctx.companyName).split(/[^a-z0-9]+/).filter((x) => x.length >= 4 && !['ltd', 'sti', 'anonim', 'sirketi', 'limited', 'hizmetleri', 'teknolojileri'].includes(x));
      const got = foldTr(ex.companyName);
      if (words.length && !words.some((x) => got.includes(x))) {
        w.push({ code: 'E07', severity: 'uyari', title: 'İşyeri uyuşmuyor', message: `Fişteki işyeri "${ex.companyName}"; başvurudaki "${ctx.companyName}".` });
      }
    }
    const diff: string[] = [];
    if (ex.startDate && ex.startDate !== ctx.startDate) diff.push(`başlangıç ${trDate(ex.startDate)} (başvuru ${trDate(ctx.startDate)})`);
    if (ex.endDate && ex.endDate !== ctx.endDate) diff.push(`bitiş ${trDate(ex.endDate)} (başvuru ${trDate(ctx.endDate)})`);
    if (diff.length) w.push({ code: 'E08', severity: 'uyari', title: 'Staj tarihleri uyuşmuyor', message: `Fişte ${diff.join(', ')}.` });
  }
  return w;
}

/**
 * Taranmış defterin AI okumasında (her sayfa "=== Sayfa N ===" ile başlar, imza/kaşe [imza]/[kaşe] diye işaretlenir)
 * günlük kaydı olup imzası ya da kaşesi görünmeyen sayfaları bulur.
 */
export function pagesMissingSignature(ocrText: string): { unsigned: number[]; unstamped: number[]; checked: number } {
  const unsigned: number[] = [];
  const unstamped: number[] = [];
  let checked = 0;
  const parts = ocrText.split(/^=+\s*Sayfa\s+(\d+)\s*=+\s*$/im);
  for (let i = 1; i < parts.length; i += 2) {
    const page = Number(parts[i]);
    const body = parts[i + 1] ?? '';
    if (!extractEntries(body).length) continue; // kapak, içindekiler vb.
    checked++;
    const f = foldTr(body);
    if (!/\[imza\]/.test(f)) unsigned.push(page);
    if (!/\[(kase|muhur)\]/.test(f)) unstamped.push(page);
  }
  return { unsigned, unstamped, checked };
}

/** İki defterin neredeyse aynı günlük kayıtlarını sayar (aynı işyerindeki öğrenciler arası kopya şüphesi). */
export function crossLogbookMatches(a: LogbookEntry[], b: LogbookEntry[], threshold = 0.85, minWords = 8): { a: IsoDate; b: IsoDate }[] {
  const prepare = (entries: LogbookEntry[]) => {
    const eligible = entries.filter((e) => e.words >= minWords);
    const sets = eligible.map((e) => wordSet(e.text));
    const own = eligible.length >= 6 ? withoutTemplate(sets) : null;
    return eligible.map((e, i) => ({ date: e.date, set: sets[i]!, own: own?.[i] }));
  };
  const bs = prepare(b);
  const out: { a: IsoDate; b: IsoDate }[] = [];
  for (const e of prepare(a)) {
    const hit = bs.find(
      (x) =>
        jaccard(e.set, x.set) >= threshold ||
        (!!e.own && !!x.own && Math.min(e.own.size, x.own.size) >= minWords && jaccard(e.own, x.own) >= OWN_THRESHOLD),
    );
    if (hit) out.push({ a: e.date, b: hit.date });
  }
  return out;
}
