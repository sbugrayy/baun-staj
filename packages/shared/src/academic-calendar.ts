/**
 * Akademik takvimden staj başvuru pencerelerinin türetilmesi.
 *
 * Yöntem (Buğra / hoca, 2026-12-15): sistem sabit bir tarih kuralı kullanmaz.
 * Önceki yılın akademik takvimini, bölümün o yıl gerçekte uyguladığı başvuru
 * tarihleriyle (bölüm duyurusu) eşleştirir; takvimdeki hangi tarihin başvuru
 * açılışını ve kapanışını belirlediğini bulur ve aynı kuralı bu yılın
 * takvimine uygular. Sonuç komisyonun onayına sunulur; komisyon düzeltebilir.
 */
import { addDays, type IsoDate, parseIso, toIso, trDate, weekday } from './dates.js';
import type { Holiday } from './holidays.js';

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

/** Akademik takvim PDF'inden çıkarılan, bölümü ilgilendiren tarihler. */
export interface AkademikTakvim {
  /** '2026-2027' */
  academicYear: string;
  guz: DateRange;
  guzAraSinav: DateRange;
  guzFinal: DateRange;
  guzButunleme: DateRange;
  bahar: DateRange;
  baharAraSinav: DateRange;
  baharFinal: DateRange;
  baharButunleme: DateRange;
  yazOkulu: DateRange | null;
  yazOkuluSinav: DateRange | null;
  tekDers: IsoDate[];
}

export const TAKVIM_ALANLARI = [
  ['guz', 'Güz yarıyılı'],
  ['guzAraSinav', 'Güz ara sınav haftası'],
  ['guzFinal', 'Güz yarıyıl sonu sınavları'],
  ['guzButunleme', 'Güz bütünleme sınavları'],
  ['bahar', 'Bahar yarıyılı'],
  ['baharAraSinav', 'Bahar ara sınav haftası'],
  ['baharFinal', 'Bahar yarıyıl sonu sınavları'],
  ['baharButunleme', 'Bahar bütünleme sınavları'],
  ['yazOkulu', 'Yaz öğretimi'],
  ['yazOkuluSinav', 'Yaz öğretimi sınavları'],
] as const satisfies readonly (readonly [keyof AkademikTakvim, string])[];

export type TakvimAlani = (typeof TAKVIM_ALANLARI)[number][0];

const ALAN_ADI = Object.fromEntries(TAKVIM_ALANLARI) as Record<TakvimAlani, string>;

/** Yılın kendi aralıkları tutarlı mı? Hatalı çıkarımı yakalamak için. */
export function validateTakvim(t: AkademikTakvim): string[] {
  const errors: string[] = [];
  const m = /^(\d{4})-(\d{4})$/.exec(t.academicYear);
  if (!m || Number(m[2]) !== Number(m[1]) + 1) errors.push(`Eğitim-öğretim yılı biçimi hatalı: ${t.academicYear}`);
  for (const [key, label] of TAKVIM_ALANLARI) {
    const r = t[key];
    if (!r) continue;
    if (r.end < r.start) errors.push(`${label}: bitiş başlangıçtan önce`);
  }
  const order: [TakvimAlani, TakvimAlani][] = [
    ['guz', 'guzFinal'],
    ['guzAraSinav', 'guzFinal'],
    ['guzFinal', 'guzButunleme'],
    ['guzButunleme', 'bahar'],
    ['baharAraSinav', 'baharFinal'],
    ['baharFinal', 'baharButunleme'],
  ];
  for (const [a, b] of order) {
    const ra = t[a];
    const rb = t[b];
    if (ra && rb && ra.start > rb.start) errors.push(`${ALAN_ADI[a]}, ${ALAN_ADI[b]} tarihinden sonra görünüyor`);
  }
  if (m && !t.guz.start.startsWith(m[1]!)) errors.push(`Güz yarıyılı ${m[1]} yılında başlamalı`);
  if (m && !t.baharButunleme.end.startsWith(m[2]!)) errors.push(`Bahar bütünlemesi ${m[2]} yılında olmalı`);
  return errors;
}

/** Bir günün ait olduğu eğitim-öğretim yılı. Yıl Eylül'de başlar: 2026-12-17 → '2026-2027'. */
export function egitimYili(today: IsoDate): string {
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) >= 9 ? 0 : 1);
  return `${y}-${y + 1}`;
}

// ---------------------------------------------------------------------------
// Kural öğrenme
// ---------------------------------------------------------------------------

/** Takvimde dayanak alınabilecek tarih: bir aralığın başı ya da sonu. */
export interface Dayanak {
  alan: TakvimAlani;
  uc: 'start' | 'end';
}

/** Dayanak tarihinden başvuru tarihine geçiş. Parametresiz tutuldu ki tek yıldan "aşırı uydurma" olmasın. */
export type Donusum = 'ayni_gun' | 'ertesi_gun' | 'onceki_gun' | 'ayin_1i' | 'sonraki_pazartesi';

export interface TarihKurali {
  dayanak: Dayanak;
  donusum: Donusum;
}

export interface BasvuruKurali {
  acilis: TarihKurali;
  kapanis: TarihKurali;
}

/** Önceki yıl(lar)dan bilinen gerçek uygulama: bölüm o yıl başvuruyu hangi tarihlerde açtı ve kapattı. */
export interface Gozlem {
  takvim: AkademikTakvim;
  acilis: IsoDate;
  kapanis: IsoDate;
  kaynak?: string;
}

const DONUSUMLER: Donusum[] = ['ayni_gun', 'ertesi_gun', 'onceki_gun', 'ayin_1i', 'sonraki_pazartesi'];

/** Eşleşen birden çok aday olursa önce bunlar seçilir (bahar sınavları staj dönemini belirler). */
const DAYANAK_ONCELIGI: TakvimAlani[] = ['baharFinal', 'baharButunleme', 'bahar', 'baharAraSinav', 'yazOkulu', 'yazOkuluSinav'];

function firstMondayAfter(d: IsoDate): IsoDate {
  let x = addDays(d, 1);
  while (weekday(x) !== 1) x = addDays(x, 1);
  return x;
}

export function uygula(k: TarihKurali, t: AkademikTakvim): IsoDate | null {
  const r = t[k.dayanak.alan];
  if (!r) return null;
  const d = r[k.dayanak.uc];
  switch (k.donusum) {
    case 'ayni_gun':
      return d;
    case 'ertesi_gun':
      return addDays(d, 1);
    case 'onceki_gun':
      return addDays(d, -1);
    case 'ayin_1i':
      return `${d.slice(0, 7)}-01`;
    case 'sonraki_pazartesi':
      return firstMondayAfter(d);
  }
}

export function kuraliAcikla(k: TarihKurali): string {
  const uc = k.dayanak.uc === 'start' ? 'başladığı' : 'bittiği';
  const alan = ALAN_ADI[k.dayanak.alan].toLocaleLowerCase('tr-TR');
  switch (k.donusum) {
    case 'ayin_1i':
      return `${alan} ${uc} ayın 1’i`;
    case 'ayni_gun':
      return `${alan} ${uc} gün`;
    case 'ertesi_gun':
      return `${alan} ${uc} günün ertesi`;
    case 'onceki_gun':
      return `${alan} ${uc} günden bir önceki gün`;
    case 'sonraki_pazartesi':
      return `${alan} ${uc} günden sonraki ilk Pazartesi`;
  }
}

function adaylar(): TarihKurali[] {
  const list: TarihKurali[] = [];
  for (const alan of DAYANAK_ONCELIGI)
    for (const uc of ['start', 'end'] as const) for (const donusum of DONUSUMLER) list.push({ dayanak: { alan, uc }, donusum });
  return list;
}

export interface OgrenilenTarih {
  /** Tüm gözlemlerle tutan kurallar, öncelik sırasıyla. İlki uygulanır. */
  eslesenler: TarihKurali[];
  secilen: TarihKurali | null;
}

export interface OgrenilenKural {
  acilis: OgrenilenTarih;
  kapanis: OgrenilenTarih;
  gozlemSayisi: number;
}

/**
 * Önceki yılların takvimi ile bölümün gerçek başvuru tarihlerini eşleştirir.
 * Her gözlemde birebir tutan kuralları döndürür.
 */
export function kuralOgren(gozlemler: Gozlem[]): OgrenilenKural {
  const bul = (hedef: (g: Gozlem) => IsoDate): OgrenilenTarih => {
    if (gozlemler.length === 0) return { eslesenler: [], secilen: null };
    const eslesenler = adaylar().filter((k) => gozlemler.every((g) => uygula(k, g.takvim) === hedef(g)));
    return { eslesenler, secilen: eslesenler[0] ?? null };
  };
  return { acilis: bul((g) => g.acilis), kapanis: bul((g) => g.kapanis), gozlemSayisi: gozlemler.length };
}

/**
 * Gözlem yokken ya da hiçbir aday tutmazken kullanılan kural. 2025-2026 takvimi
 * ile bölümün 2026 yaz duyurusu (1 Haziran–15 Temmuz) eşleştirilerek bulunmuştur.
 */
export const VARSAYILAN_KURAL: BasvuruKurali = {
  acilis: { dayanak: { alan: 'baharFinal', uc: 'start' }, donusum: 'ayin_1i' },
  kapanis: { dayanak: { alan: 'baharButunleme', uc: 'end' }, donusum: 'ertesi_gun' },
};

// ---------------------------------------------------------------------------
// Pencerelerin türetilmesi
// ---------------------------------------------------------------------------

export interface YasakAralik extends DateRange {
  baslik: string;
}

export interface TuretilmisPencereler {
  academicYear: string;
  kural: BasvuruKurali;
  /** Kuralın nereden geldiği, insan okuyabilir. */
  kuralAciklamasi: string[];
  yaz: {
    basvuru: DateRange;
    enErkenBaslangic: IsoDate;
    enGecBitis: IsoDate;
    /** Sonraki yılın takvimi yoksa güz başlangıcı tahmin edilir. */
    enGecBitisTahmini: boolean;
    /** Yaz öğretimine kayıtlı öğrenci bu aralıkta staj yapamaz. */
    yazOkulu: DateRange | null;
  };
  donemIci: { donem: 'guz' | 'bahar'; aralik: DateRange; yasak: YasakAralik[] }[];
  /** Komisyonun bakması gereken noktalar. */
  uyarilar: string[];
}

function isWorkday(d: IsoDate, holidays: Set<string>): boolean {
  const wd = weekday(d);
  return wd >= 1 && wd <= 5 && !holidays.has(d);
}

export interface TuretmeSecenekleri {
  holidays: Holiday[];
  /** Sonraki eğitim-öğretim yılının güz başlangıcı (biliniyorsa). */
  sonrakiGuzBaslangici?: IsoDate | null;
  ogrenilen?: OgrenilenKural | null;
}

export function pencereleriTuret(t: AkademikTakvim, opts: TuretmeSecenekleri): TuretilmisPencereler {
  const holidays = new Set(opts.holidays.map((h) => h.date));
  const uyarilar: string[] = [];
  const aciklama: string[] = [];
  const ogr = opts.ogrenilen;

  const sec = (o: OgrenilenTarih | undefined, varsayilan: TarihKurali, ad: string): TarihKurali => {
    if (o?.secilen) return o.secilen;
    if (ogr && ogr.gozlemSayisi > 0)
      uyarilar.push(`Önceki yılın ${ad} tarihini açıklayan bir kural bulunamadı; varsayılan kural kullanıldı.`);
    else uyarilar.push(`Önceki yıla ait bölüm uygulaması (gözlem) yok; ${ad} için varsayılan kural kullanıldı.`);
    return varsayilan;
  };
  const kural: BasvuruKurali = {
    acilis: sec(ogr?.acilis, VARSAYILAN_KURAL.acilis, 'başvuru açılış'),
    kapanis: sec(ogr?.kapanis, VARSAYILAN_KURAL.kapanis, 'başvuru kapanış'),
  };

  const acilis = uygula(kural.acilis, t)!;
  const kapanis = uygula(kural.kapanis, t)!;
  aciklama.push(`Başvuru açılışı: ${kuraliAcikla(kural.acilis)} → ${trDate(acilis)}`);
  aciklama.push(`Başvuru kapanışı: ${kuraliAcikla(kural.kapanis)} → ${trDate(kapanis)}`);

  // Önceki yıla eşit derecede uyan diğer yorumlar bu yıl farklı sonuç veriyorsa komisyona söyle.
  for (const [ad, o, secilen] of [
    ['açılış', ogr?.acilis, acilis],
    ['kapanış', ogr?.kapanis, kapanis],
  ] as const) {
    if (!o) continue;
    const farkli = o.eslesenler
      .map((k) => ({ k, d: uygula(k, t) }))
      .filter((x) => x.d && x.d !== secilen);
    if (farkli.length)
      uyarilar.push(
        `Önceki yıla aynı derecede uyan başka bir yorum bu yıl farklı ${ad} tarihi veriyor: ` +
          farkli.map((x) => `${kuraliAcikla(x.k)} → ${trDate(x.d!)}`).join('; ') +
          '. Komisyon hangisinin geçerli olduğunu onaylamalı.',
      );
  }

  if (!isWorkday(kapanis, holidays))
    uyarilar.push(`Başvuru kapanışı (${trDate(kapanis)}) iş günü değil; komisyon gerekirse ilk iş gününe kaydırabilir.`);
  if (!isWorkday(acilis, holidays))
    uyarilar.push(`Başvuru açılışı (${trDate(acilis)}) iş günü değil.`);

  // Staj en erken bütünleme bitişinden sonraki ilk Pazartesi; o gün tatilse ilk iş günü.
  let enErken = firstMondayAfter(t.baharButunleme.end);
  while (!isWorkday(enErken, holidays)) enErken = addDays(enErken, 1);
  aciklama.push(`Staj en erken: bahar bütünlemesinden sonraki ilk Pazartesi → ${trDate(enErken)}`);

  // En geç: sonraki güz yarıyılı başlamadan önceki son iş günü.
  let guzBas = opts.sonrakiGuzBaslangici ?? null;
  const tahmini = !guzBas;
  if (!guzBas) {
    // Aynı haftanın aynı gününe denk gelsin diye 52 hafta (364 gün) ekle.
    guzBas = addDays(t.guz.start, 364);
    uyarilar.push(
      `Sonraki yılın akademik takvimi henüz yok; güz başlangıcı ${trDate(guzBas)} olarak tahmin edildi. Yeni takvim yayımlanınca en geç bitiş tarihi güncellenir.`,
    );
  }
  let enGec = addDays(guzBas, -1);
  while (!isWorkday(enGec, holidays)) enGec = addDays(enGec, -1);
  aciklama.push(`Staj en geç: ${tahmini ? 'tahmini ' : ''}güz başlangıcından (${trDate(guzBas)}) önceki son iş günü → ${trDate(enGec)}`);

  const yasak = (donem: 'guz' | 'bahar'): YasakAralik[] => {
    const p = donem === 'guz' ? 'Güz' : 'Bahar';
    const list: YasakAralik[] = [
      { baslik: `${p} ara sınav haftası`, ...t[`${donem}AraSinav`] },
      { baslik: `${p} yarıyıl sonu sınavları`, ...t[`${donem}Final`] },
      { baslik: `${p} bütünleme sınavları`, ...t[`${donem}Butunleme`] },
    ];
    return list;
  };

  return {
    academicYear: t.academicYear,
    kural,
    kuralAciklamasi: aciklama,
    yaz: { basvuru: { start: acilis, end: kapanis }, enErkenBaslangic: enErken, enGecBitis: enGec, enGecBitisTahmini: tahmini, yazOkulu: t.yazOkulu },
    donemIci: [
      { donem: 'guz', aralik: { start: t.guz.start, end: t.guzButunleme.end }, yasak: yasak('guz') },
      { donem: 'bahar', aralik: { start: t.bahar.start, end: t.baharButunleme.end }, yasak: yasak('bahar') },
    ],
    uyarilar,
  };
}

/** Dönem içi staj: başvuru, stajın başlayacağı aydan önceki ayın 10'una kadar yapılır (bölüm kuralı). */
export function donemIciBasvuruSonGunu(stajBaslangic: IsoDate): IsoDate {
  const d = parseIso(stajBaslangic);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  d.setUTCDate(10);
  return toIso(d);
}

// ---------------------------------------------------------------------------
// Veritabanı satırlarına dönüşüm
// ---------------------------------------------------------------------------

export type TakvimOlayTuru =
  | 'guz_donemi'
  | 'bahar_donemi'
  | 'yaz_okulu'
  | 'ara_sinav'
  | 'final'
  | 'butunleme'
  | 'tek_ders'
  | 'staj_basvuru_yaz'
  | 'staj_yaz_donemi'
  | 'staj_basvuru_donem_ici';

export interface TakvimOlayi {
  kind: TakvimOlayTuru;
  title: string;
  start: IsoDate;
  end: IsoDate;
}

export function takvimOlaylari(t: AkademikTakvim): TakvimOlayi[] {
  const e: TakvimOlayi[] = [
    { kind: 'guz_donemi', title: 'Güz yarıyılı', ...t.guz },
    { kind: 'ara_sinav', title: 'Güz ara sınav haftası', ...t.guzAraSinav },
    { kind: 'final', title: 'Güz yarıyıl sonu sınavları', ...t.guzFinal },
    { kind: 'butunleme', title: 'Güz bütünleme sınavları', ...t.guzButunleme },
    { kind: 'bahar_donemi', title: 'Bahar yarıyılı', ...t.bahar },
    { kind: 'ara_sinav', title: 'Bahar ara sınav haftası', ...t.baharAraSinav },
    { kind: 'final', title: 'Bahar yarıyıl sonu sınavları', ...t.baharFinal },
    { kind: 'butunleme', title: 'Bahar bütünleme sınavları', ...t.baharButunleme },
  ];
  if (t.yazOkulu) {
    const end = t.yazOkuluSinav && t.yazOkuluSinav.end > t.yazOkulu.end ? t.yazOkuluSinav.end : t.yazOkulu.end;
    e.push({ kind: 'yaz_okulu', title: 'Yaz öğretimi (sınavlar dahil)', start: t.yazOkulu.start, end });
  }
  for (const d of t.tekDers) e.push({ kind: 'tek_ders', title: 'Tek ders sınavı', start: d, end: d });
  return e;
}

export function turetilmisOlaylar(p: TuretilmisPencereler): TakvimOlayi[] {
  return [
    { kind: 'staj_basvuru_yaz', title: 'Yaz stajı başvuruları', ...p.yaz.basvuru },
    {
      kind: 'staj_yaz_donemi',
      title: p.yaz.enGecBitisTahmini ? 'Yaz stajı yapılabilecek dönem (bitiş tahmini)' : 'Yaz stajı yapılabilecek dönem',
      start: p.yaz.enErkenBaslangic,
      end: p.yaz.enGecBitis,
    },
    ...p.donemIci.map((d) => ({
      kind: 'staj_basvuru_donem_ici' as const,
      title: `${d.donem === 'guz' ? 'Güz' : 'Bahar'} dönem içi staj (başvuru: stajdan önceki ayın 10'una kadar)`,
      ...d.aralik,
    })),
  ];
}
