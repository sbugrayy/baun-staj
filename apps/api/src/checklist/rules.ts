import { readFile } from 'node:fs/promises';
import {
  type ApplicationForm,
  checkPersonName,
  checkStudentNo,
  classifyPhone,
  countWorkdays,
  DOCUMENT_LABELS,
  donemIciBasvuruSonGunu,
  type DocumentKind,
  type Ek1FieldKey,
  type Ek1Fields,
  egitimYili,
  type FindingStatus,
  gunAdi,
  type Holiday,
  isBlank,
  isDenetimEmail,
  isExtension,
  type IsoDate,
  isValidStartDay,
  isValidTckn,
  parseDenetimDate,
  parseEH,
  parseNationalIdField,
  rangesOverlap,
  type Severity,
  sonTeslimGunu,
  splitPhones,
  TESLIM_EN_AZ_GUN,
  addDays,
  trDate,
  YAZ_STAJ_DONEMLERI,
  YAZ_STAJI_IS_GUNU,
} from '@baun-staj/shared';
import { openXlsx } from '../lib/xlsx.js';
import { ek3Mismatches, findEk3Row } from '../mail/ek3.js';
import type { PdfInspection } from '../lib/pdf-inspect.js';

export interface CalendarEvent {
  academicYear: string;
  kind: string;
  title: string;
  start: IsoDate;
  end: IsoDate;
}

export interface CheckDocument {
  kind: DocumentKind;
  mimeType: string;
  path: string;
  /** Belgenin sisteme yüklendiği an (ISO zaman damgası). Madde 21'de "teslim" budur. */
  uploadedAt?: string;
}

export interface CheckContext {
  form: ApplicationForm;
  user: { fullName: string; studentNo: string | null; department: string };
  documents: CheckDocument[];
  holidays: Holiday[];
  calendar: CalendarEvent[];
  /** Öğrencinin daha önce komisyonca onaylanmış staj numaraları (I, II). */
  approvedInternshipNos: string[];
  today: IsoDate;
  /** EK-1/EK-1A'dan modelin okuduğu alanlar. Belge yoksa ya da okunamadıysa null. Motor doldurur. */
  ek1Fields?: Ek1Fields | null;
  /** PDF iç yapı incelemesi (belge türüne göre). Motor doldurur. */
  pdf?: Partial<Record<DocumentKind, PdfInspection | null>>;
}

export interface RuleOutcome {
  status: FindingStatus;
  message?: string;
  /** Maddenin YAML'daki önemini bu bulgu için değiştirir. */
  severity?: Severity;
}

export type Rule = (ctx: CheckContext) => RuleOutcome | Promise<RuleOutcome>;

const ok = (message?: string): RuleOutcome => ({ status: 'gecti', message });
const bad = (message: string, severity?: Severity): RuleOutcome => ({ status: 'hata', message, severity });
const has = (ctx: CheckContext, k: DocumentKind) => ctx.documents.some((d) => d.kind === k);
const trLower = (s: string) => s.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const formDoc = (ctx: CheckContext) => ctx.documents.find((d) => d.kind === 'ek1' || d.kind === 'ek1a');
const show = (v: unknown) => (isBlank(v) ? 'boş' : `"${String(v).trim()}"`);

const NO_FORM: RuleOutcome = { status: 'uygulanmaz', message: 'EK-1/EK-1A yüklenmemiş (bkz. E01).' };
const UNREAD: RuleOutcome = {
  status: 'kontrol_edilemedi',
  message: 'EK-1 üzerindeki alan okunamadı (AI belge incelemesi yapılamadı); komisyon elle kontrol etmeli.',
};
const FROM_FORM_NOTE = 'EK-1 okunamadığı için başvuru formundaki değere bakıldı';
const FROM_FORM = ` (${FROM_FORM_NOTE})`;

/**
 * Bir EK-1 alanının değeri. Model belgeyi okuyabildiyse belgedeki değer; okuyamadıysa
 * ve başvuru formunda karşılığı varsa formdaki değer (bulguda bunun belirtilmesi için `fromForm`).
 */
function field(ctx: CheckContext, key: Ek1FieldKey, fallback?: (f: ApplicationForm) => string): { v: unknown; fromForm: boolean } | null {
  if (ctx.ek1Fields) return { v: ctx.ek1Fields[key], fromForm: false };
  if (fallback) return { v: fallback(ctx.form), fromForm: true };
  return null;
}

/** Kural motoru maddesi; EK-1 yoksa uygulanmaz, alan okunamadıysa kontrol edilemedi döner. */
function ek1Rule(
  key: Ek1FieldKey,
  fallback: ((f: ApplicationForm) => string) | undefined,
  check: (v: unknown, ctx: CheckContext) => RuleOutcome,
): Rule {
  return (ctx) => {
    if (!formDoc(ctx)) return NO_FORM;
    const f = field(ctx, key, fallback);
    if (!f) return UNREAD;
    const out = check(f.v, ctx);
    if (!f.fromForm) return out;
    return { ...out, message: out.message ? out.message + FROM_FORM : FROM_FORM_NOTE };
  };
}

const ehForm = (b: boolean) => (b ? 'E' : 'H');

function ehRule(key: Ek1FieldKey, label: string, fallback?: (f: ApplicationForm) => string): Rule {
  return ek1Rule(key, fallback, (v) =>
    parseEH(v) ? ok() : bad(`${label} alanına E (Evet) ya da H (Hayır) yazılmalı; yazılan: ${show(v)}.`),
  );
}

function nonEmptyRule(key: Ek1FieldKey, label: string, fallback?: (f: ApplicationForm) => string): Rule {
  return ek1Rule(key, fallback, (v) => (isBlank(v) ? bad(`${label} yazılmamış.`) : ok()));
}

const truthy = (v: unknown) => v === true || (typeof v === 'string' && /^(true|evet|var|e)$/i.test(v.trim()));
const anyValidPhone = (v: unknown) => splitPhones(v).some((p) => classifyPhone(p) !== null);

/** Formdaki staj tarihleri; EK-1 okunduysa belgedekiler, okunamadıysa başvuru formundakiler. */
function internshipDates(ctx: CheckContext): { start: IsoDate | null; end: IsoDate | null; fromForm: boolean } {
  if (ctx.ek1Fields) {
    return {
      start: parseDenetimDate(ctx.ek1Fields.baslama_tarihi),
      end: parseDenetimDate(ctx.ek1Fields.bitis_tarihi),
      fromForm: false,
    };
  }
  return { start: ctx.form.startDate, end: ctx.form.endDate, fromForm: true };
}

function saturdayCounts(ctx: CheckContext): boolean {
  if (ctx.ek1Fields) return parseEH(ctx.ek1Fields.cumartesi) === 'E';
  return ctx.form.saturdayIncluded;
}

/** Madde 26: yaz stajı yapılabilecek dönem. Önce onaylı akademik takvim, yoksa denetim kurallarındaki tablo. */
export function yazStajDonemi(ctx: Pick<CheckContext, 'calendar'>, year: number): { start: IsoDate; end: IsoDate | null; kaynak: string } | null {
  const ey = `${year - 1}-${year}`;
  const but = ctx.calendar.find((e) => e.kind === 'butunleme' && e.academicYear === ey && /bahar/i.test(e.title));
  const guz = ctx.calendar.find((e) => e.kind === 'guz_donemi' && e.academicYear === `${year}-${year + 1}`);
  const table = YAZ_STAJ_DONEMLERI.find((d) => d.yil === year);
  const butEnd = but?.end ?? table?.butunlemeBitis;
  if (!butEnd) return null;
  const guzStart = guz?.start ?? table?.guzBaslangic ?? null;
  return {
    start: addDays(butEnd, 1),
    end: guzStart ? addDays(guzStart, -1) : null,
    kaynak: but ? `${ey} akademik takvimi` : 'denetim kurallarındaki akademik takvim tablosu',
  };
}

/** Sayfa resmi ve ayrı resim bulgularından madde 19/20/22 için PDF kararı. */
function pdfRule(what: string): Rule {
  return (ctx) => {
    const doc = formDoc(ctx);
    if (!doc) return NO_FORM;
    if (doc.mimeType !== 'application/pdf') return { status: 'uygulanmaz' }; // fotoğraf/tarama görüntüsü: yalnız model
    const p = ctx.pdf?.[doc.kind];
    if (!p) return { status: 'kontrol_edilemedi', message: 'PDF iç yapısı incelenemedi; komisyon elle kontrol etmeli.' };
    if (p.scannedPages === 0)
      return bad(
        `Yüklenen EK-1 taranmış bir kâğıt değil, bilgisayarda üretilmiş bir PDF; bu durumda ${what} ıslak olamaz. Islak imzalı ve kaşeli formu tarayıp (ya da fotoğrafını çekip) yükleyin.`,
      );
    if (p.duplicates.length)
      return {
        status: 'kontrol_edilemedi',
        message: `PDF'te sayfadan ayrı eklenmiş bir resim başka başvuruların belgelerinde de birebir aynı bulunuyor; ${what} resim olarak yapıştırılmış olabilir. Komisyon kontrol etmeli.`,
      };
    if (p.overlayImages.length)
      return {
        status: 'kontrol_edilemedi',
        message: `Taranmış sayfanın üzerine ayrıca ${p.overlayImages.length} resim eklenmiş; ${what} resim olarak yapıştırılmış olabilir. Komisyon kontrol etmeli.`,
      };
    return { status: 'uygulanmaz' };
  };
}

function surname(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => /^\p{L}{2,}$/u.test(w));
  return trLower(words[words.length - 1] ?? '');
}

/**
 * Kural motoruyla (kodla) karar verilen maddeler. Kimliği burada olmayan maddeler
 * yalnızca modelle değerlendirilir; ikisinde birden olanların (model_pdf, kural_model)
 * sonuçları birleştirilir ve kötü olan sonuç alınır.
 */
export const RULES: Record<string, Rule> = {
  // ---------------------------------------------------------------- Denetim kuralları
  M01: ek1Rule('ogrenci_no', (f) => f.studentNo, (v, ctx) => {
    const r = checkStudentNo(v, Number(ctx.today.slice(0, 4)));
    return r.ok ? ok() : bad(`Öğrenci numarası (${show(v)}) geçerli değil: ${r.reason}.`);
  }),

  M02: ek1Rule('ad_soyad', (f) => f.fullName, (v) => {
    const r = checkPersonName(v);
    return r.ok ? ok() : bad(`Ad soyad (${show(v)}) uygun değil: ${r.reason}.`);
  }),

  M03(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    const f = field(ctx, 'tc_kimlik_no', (x) => x.nationalId);
    if (!f) return UNREAD;
    const id = parseNationalIdField(f.v);
    const note = f.fromForm ? FROM_FORM : '';
    if (!/^\d{11}$/.test(id)) return bad(`Kimlik numarası (${show(f.v)}) 11 haneli olmalı ve yalnızca rakamdan oluşmalı.${note}`);
    if (id[0] === '0') return bad(`Kimlik numarasının ilk hanesi 0 olamaz.${note}`);
    if (!isValidTckn(id)) return bad(`Kimlik numarası (${id}) doğrulama hanelerini (10. ve 11. hane) geçmiyor; numarayı kontrol edin.${note}`);
    if (id.startsWith('99') && !f.fromForm && isBlank(ctx.ek1Fields?.uyruk))
      return bad('Numara 99 ile başlıyor (yabancı kimlik numarası); formda uyruğunuzu da yazmalısınız.');
    return f.fromForm ? ok(FROM_FORM_NOTE) : ok();
  },

  M04(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    const e = field(ctx, 'ogrenci_eposta', (x) => x.email);
    const p = field(ctx, 'ogrenci_telefon', (x) => x.phone);
    if (!e || !p) return UNREAD;
    const problems: string[] = [];
    if (isBlank(e.v)) problems.push('e-posta yazılmamış');
    else if (!isDenetimEmail(e.v)) problems.push(`e-posta (${show(e.v)}) geçerli bir adres değil`);
    if (isBlank(p.v)) problems.push('telefon yazılmamış');
    else if (classifyPhone(p.v) !== 'cep') problems.push(`telefon (${show(p.v)}) bir cep telefonu olmalı (05XX XXX XX XX)`);
    const note = e.fromForm ? FROM_FORM : '';
    return problems.length ? bad(`Öğrenci iletişim bilgileri: ${problems.join('; ')}.${note}`) : ok(note ? FROM_FORM_NOTE : undefined);
  },

  M05: nonEmptyRule('firma_adi', 'Staj yapılan yerin adı', (f) => f.companyName),
  M06: nonEmptyRule('faaliyet_alani', 'Staj yapılan yerin faaliyet alanı'),

  M07: ek1Rule('firma_telefon', undefined, (v, ctx) => {
    if (isBlank(v)) {
      if (truthy(ctx.ek1Fields?.firma_kasesi_var) && anyValidPhone(ctx.ek1Fields?.firma_kasesi_telefon))
        return ok('Alan boş, firma bölümündeki kaşede telefon yazıyor (kaşe istisnası).');
      return bad('Firma telefonu yazılmamış ve firma bölümünde telefonu yazan bir kaşe yok.');
    }
    if (anyValidPhone(v)) return ok();
    return bad(
      `Firma telefonu (${show(v)}) geçerli bir numara değil. Alan koduyla birlikte 10 haneli sabit hat, cep, 0850 ya da 444'lü numara olmalı; kısa ve dahili numaralar kabul edilmez.`,
    );
  }),

  M08: ek1Rule('firma_eposta', undefined, (v, ctx) => {
    if (isBlank(v)) {
      if (truthy(ctx.ek1Fields?.firma_kasesi_var) && isDenetimEmail(ctx.ek1Fields?.firma_kasesi_eposta))
        return ok('Alan boş, firma bölümündeki kaşede e-posta yazıyor (kaşe istisnası).');
      return bad('Firma e-postası yazılmamış ve firma bölümünde e-postayı yazan bir kaşe yok.');
    }
    return isDenetimEmail(v) ? ok() : bad(`Firma e-postası (${show(v)}) geçerli bir adres değil.`);
  }),

  M11: ehRule('yurt_disi', 'Yurt dışı stajı', (f) => ehForm(f.isAbroad)),

  M12(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    const d = internshipDates(ctx);
    const raw = ctx.ek1Fields;
    const problems: string[] = [];
    if (!d.start) problems.push(raw && isBlank(raw.baslama_tarihi) ? 'başlama tarihi yazılmamış' : `başlama tarihi (${show(raw?.baslama_tarihi)}) gün.ay.yıl biçiminde geçerli bir tarih değil`);
    if (!d.end) problems.push(raw && isBlank(raw.bitis_tarihi) ? 'bitiş tarihi yazılmamış' : `bitiş tarihi (${show(raw?.bitis_tarihi)}) gün.ay.yıl biçiminde geçerli bir tarih değil`);
    if (d.start && d.end && d.start >= d.end) problems.push(`başlama tarihi (${trDate(d.start)}) bitiş tarihinden (${trDate(d.end)}) önce olmalı`);
    const note = d.fromForm ? FROM_FORM : '';
    return problems.length ? bad(`Staj tarihleri: ${problems.join('; ')}.${note}`) : ok(note ? FROM_FORM_NOTE : undefined);
  },

  M13: ehRule('cumartesi', 'Cumartesi çalışma', (f) => ehForm(f.saturdayIncluded)),
  M14: ehRule('ucret', 'Ücret', (f) => ehForm(f.isPaid)),

  M15: ek1Rule('yetkili_ad_soyad', undefined, (v) => {
    const r = checkPersonName(v, { yetkili: true });
    return r.ok ? ok() : bad(`Yetkilinin adı soyadı (${show(v)}) uygun değil: ${r.reason}.`);
  }),

  M16: nonEmptyRule('yetkili_unvan', 'Yetkilinin görev unvanı'),

  M17: ek1Rule('yetkili_eposta', undefined, (v, ctx) => {
    if (isBlank(v)) {
      if (truthy(ctx.ek1Fields?.yetkili_kasesi_var) && isDenetimEmail(ctx.ek1Fields?.yetkili_kasesi_eposta))
        return ok('Alan boş, yetkili bölümündeki kaşede e-posta yazıyor (kaşe istisnası).');
      return bad('Yetkilinin e-postası yazılmamış ve yetkili bölümündeki kaşede e-posta yok.');
    }
    return isDenetimEmail(v) ? ok() : bad(`Yetkilinin e-postası (${show(v)}) geçerli bir adres değil.`);
  }),

  M18: ek1Rule('yetkili_telefon', undefined, (v, ctx) => {
    const f = ctx.ek1Fields ?? {};
    if (isBlank(v)) {
      if (truthy(f.yetkili_kasesi_var) && anyValidPhone(f.yetkili_kasesi_telefon))
        return ok('Alan boş, yetkili bölümündeki kaşede telefon yazıyor (kaşe istisnası).');
      return bad('Yetkilinin telefonu yazılmamış ve kaşede de numara yok.');
    }
    if (anyValidPhone(v)) return ok();
    const firmPhoneKnown = anyValidPhone(f.firma_telefon) || anyValidPhone(f.firma_kasesi_telefon) || anyValidPhone(f.yetkili_kasesi_telefon);
    if (splitPhones(v).some(isExtension) && firmPhoneKnown) return ok('Dahili numara yazılmış; firmanın telefonu formda ya da kaşede yazılı olduğu için kabul edildi.');
    return bad(`Yetkilinin telefonu (${show(v)}) geçerli bir numara değil${splitPhones(v).some(isExtension) ? '; dahili numara yalnızca firmanın telefonu formda ya da kaşede yazılıysa kabul edilir' : ''}.`);
  }),

  M19: pdfRule('kaşe'),
  M20: pdfRule('yetkili imzası'),
  M22: pdfRule('öğrenci imzası'),

  M21(ctx) {
    const doc = formDoc(ctx);
    if (!doc) return NO_FORM;
    const problems: string[] = [];
    const uploaded = doc.uploadedAt ? doc.uploadedAt.slice(0, 10) : ctx.today;
    const { start } = internshipDates(ctx);
    let unread = false;
    if (ctx.ek1Fields) {
      const raw = ctx.ek1Fields.onay_tarihi;
      const onay = parseDenetimDate(raw);
      if (isBlank(raw)) problems.push('öğrencinin onayı kısmına tarih yazılmamış');
      else if (!onay) problems.push(`onay tarihi (${show(raw)}) gün.ay.yıl biçiminde geçerli bir tarih değil`);
      else if (onay > uploaded) problems.push(`onay tarihi (${trDate(onay)}) belgenin yüklendiği günden (${trDate(uploaded)}) sonra olamaz`);
    } else unread = true;
    if (start) {
      const son = sonTeslimGunu(start);
      if (uploaded > son)
        problems.push(
          `belge ${trDate(uploaded)} tarihinde yüklendi; staj başlangıcından (${trDate(start)}) en az ${TESLIM_EN_AZ_GUN} gün önce, yani en geç ${trDate(son)} tarihinde teslim edilmeliydi`,
        );
    }
    if (problems.length) return bad(`Onay tarihi ve teslim: ${problems.join('; ')}.`);
    if (unread) return { status: 'kontrol_edilemedi', message: `Teslim zamanı uygun (en az ${TESLIM_EN_AZ_GUN} gün önce), ancak EK-1'deki onay tarihi okunamadı; komisyon kontrol etmeli.` };
    return ok();
  },

  M26(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    if (ctx.form.internshipType === 'donem_ici') return { status: 'uygulanmaz', message: 'Dönem içi staj; tarih koşulları E06 maddesinde.' };
    const d = internshipDates(ctx);
    if (!d.start || !d.end || d.start >= d.end) return bad('Staj tarihleri okunamadığı ya da hatalı olduğu için iş günü hesaplanamadı (bkz. madde 12).');
    const note = d.fromForm ? FROM_FORM : '';
    const problems: string[] = [];

    // "Yapacağı Staj Türü ve Gün Sayısı" alanı
    const gunRaw = ctx.ek1Fields ? ctx.ek1Fields.gun_sayisi : String(ctx.form.declaredDays);
    const gun = Number(/(\d+)/.exec(String(gunRaw ?? ''))?.[1] ?? NaN);
    if (gun !== YAZ_STAJI_IS_GUNU) problems.push(`"Yapacağı Staj Türü ve Gün Sayısı" alanında ${YAZ_STAJI_IS_GUNU} gün yazmalı (yazılan: ${show(gunRaw)}); yaz stajı her zaman ${YAZ_STAJI_IS_GUNU} iş günüdür`);

    const saturday = saturdayCounts(ctx);
    const { count, skippedHolidays } = countWorkdays(d.start, d.end, { saturday, holidays: ctx.holidays });
    if (count !== YAZ_STAJI_IS_GUNU) {
      const tatil = skippedHolidays.length ? ` (sayılmayan tatiller: ${skippedHolidays.map((h) => `${trDate(h.date)} ${h.name}`).join(', ')})` : '';
      problems.push(
        `${trDate(d.start)}–${trDate(d.end)} arasında ${count} iş günü var${tatil}${saturday ? ', cumartesiler dahil' : ''}; tam ${YAZ_STAJI_IS_GUNU} olmalı`,
      );
    }

    const year = Number(d.start.slice(0, 4));
    const donem = yazStajDonemi(ctx, year);
    if (donem) {
      if (d.start < donem.start)
        problems.push(`staj, bahar bütünleme sınavları bittikten sonra (en erken ${trDate(donem.start)}) başlamalı (${donem.kaynak})`);
      if (donem.end && d.end > donem.end)
        problems.push(`staj, güz yarıyılı başlamadan (en geç ${trDate(donem.end)}) bitmeli (${donem.kaynak})`);
    }
    if (problems.length) return bad(`Staj tarihleri uygun değil: ${problems.join('; ')}.${note}`);
    if (!donem) return { status: 'kontrol_edilemedi', message: `${year} yazı için akademik takvim yok; iş günü sayısı uygun, dönem uygunluğunu komisyon kontrol etmeli.${note}` };
    if (!donem.end) return ok(`${count} iş günü. ${year + 1}-${year + 2} güz başlangıcı henüz bilinmediği için bitiş sınırı denetlenmedi.${note}`);
    return ok(`${count} iş günü; ${trDate(donem.start)}–${trDate(donem.end)} yaz stajı dönemi içinde.${note}`);
  },

  // ---------------------------------------------------------------- Bölüm ek kontrolleri
  E01(ctx) {
    const missing: DocumentKind[] = [];
    const formKind: DocumentKind = ctx.form.internshipType === 'yaz' ? 'ek1' : 'ek1a';
    if (!has(ctx, 'ek1') && !has(ctx, 'ek1a')) missing.push(formKind);
    if (!has(ctx, 'ek3')) missing.push('ek3');
    if (ctx.form.isPaid && !ctx.form.isPublicInstitution && !has(ctx, 'ek2')) missing.push('ek2');
    if (ctx.form.internshipType === 'donem_ici' && !has(ctx, 'transkript')) missing.push('transkript');
    const problems: string[] = [];
    if (missing.length) {
      const why: string[] = [];
      if (missing.includes('ek2')) why.push('Ücretli stajda EK-2 zorunludur.');
      if (missing.includes('transkript')) why.push('Dönem içi stajda transkript zorunludur.');
      problems.push(`Başvurunuzda ${missing.map((m) => DOCUMENT_LABELS[m]).join(', ')} bulunamadı. ${why.join(' ')}`.trim());
    }
    if (has(ctx, 'ek1') && has(ctx, 'ek1a')) problems.push('EK-1 ve EK-1A birlikte yüklenmiş; staj türünüze uygun olanı bırakın.');
    if (ctx.form.internshipType === 'yaz' && has(ctx, 'ek1a') && !has(ctx, 'ek1')) problems.push('Yaz stajı için EK-1A değil EK-1 yüklenmelidir.');
    if (ctx.form.internshipType === 'donem_ici' && has(ctx, 'ek1') && !has(ctx, 'ek1a')) problems.push('Dönem içi staj için EK-1 değil EK-1A yüklenmelidir.');
    const ek3 = ctx.documents.find((d) => d.kind === 'ek3');
    if (ek3 && ek3.mimeType !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') problems.push('EK-3 alanına Excel (.xlsx) dosyası yüklenmelidir.');
    return problems.length ? bad(`${problems.join(' ')} Lütfen düzeltip tekrar gönderin.`) : ok();
  },

  E02(ctx) {
    const problems: string[] = [];
    const f = ctx.form;
    if (trLower(f.fullName) !== trLower(ctx.user.fullName))
      problems.push(`Formdaki ad soyad (${f.fullName}) okul hesabınızdaki adla (${ctx.user.fullName}) aynı değil.`);
    if (ctx.user.studentNo && f.studentNo !== ctx.user.studentNo)
      problems.push(`Formdaki öğrenci numarası (${f.studentNo}) hesabınızdaki numarayla (${ctx.user.studentNo}) aynı değil.`);
    if (ctx.user.department !== 'Bilgisayar Mühendisliği') problems.push('Sistem yalnızca Bilgisayar Mühendisliği öğrencileri içindir.');
    const e = ctx.ek1Fields;
    if (e) {
      const diff = (label: string, a: string, b: unknown) =>
        !isBlank(b) && a !== String(b) && problems.push(`EK-1'deki ${label} (${String(b).trim()}) başvuru formundakiyle (${a}) aynı değil.`);
      const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
      if (!isBlank(e.ogrenci_no) && digits(e.ogrenci_no) !== f.studentNo) diff('öğrenci numarası', f.studentNo, e.ogrenci_no);
      if (!isBlank(e.ad_soyad) && trLower(String(e.ad_soyad)) !== trLower(f.fullName)) diff('ad soyad', f.fullName, e.ad_soyad);
      if (!isBlank(e.tc_kimlik_no) && parseNationalIdField(e.tc_kimlik_no) !== f.nationalId.replace(/\s/g, '')) diff('kimlik numarası', f.nationalId, e.tc_kimlik_no);
      const s = parseDenetimDate(e.baslama_tarihi);
      const en = parseDenetimDate(e.bitis_tarihi);
      if (s && s !== f.startDate) diff('başlama tarihi', trDate(f.startDate), trDate(s));
      if (en && en !== f.endDate) diff('bitiş tarihi', trDate(f.endDate), trDate(en));
      const sat = parseEH(e.cumartesi);
      if (sat && sat !== ehForm(f.saturdayIncluded)) diff('Cumartesi bilgisi', ehForm(f.saturdayIncluded), sat);
      const paid = parseEH(e.ucret);
      if (paid && paid !== ehForm(f.isPaid)) diff('ücret bilgisi', ehForm(f.isPaid), paid);
    }
    return problems.length ? bad(problems.join(' ')) : ok();
  },

  // Başvuru penceresi: akademik takvimden türetilen ve komisyonca onaylanan 'staj_*' kayıtları
  E03(ctx) {
    const { startDate } = ctx.form;
    if (ctx.form.internshipType === 'donem_ici') {
      const sonGun = donemIciBasvuruSonGunu(startDate);
      if (ctx.today > sonGun)
        return bad(
          `Dönem içi staj başvurusu, stajın başlayacağı aydan önceki ayın 10'una kadar yapılır. ${trDate(startDate)} tarihinde başlayan staj için son gün ${trDate(sonGun)} idi; başlangıç tarihini ileri alın.`,
        );
      return ok();
    }
    const windows = ctx.calendar.filter((e) => e.kind === 'staj_basvuru_yaz');
    if (windows.length === 0) return { status: 'kontrol_edilemedi', message: 'Yaz stajı için onaylı başvuru penceresi henüz yok; komisyon kontrol etmeli.' };
    const current = windows.find((w) => w.start <= ctx.today && ctx.today <= w.end);
    const buYil = egitimYili(ctx.today);
    if (!current && !windows.some((w) => w.academicYear === buYil))
      return { status: 'kontrol_edilemedi', message: `${buYil} akademik takvimi henüz komisyonca onaylanmadı; başvuru penceresi komisyon tarafından kontrol edilecek.` };
    if (!current) {
      const list = windows.map((w) => `${w.academicYear}: ${trDate(w.start)}–${trDate(w.end)}`).join(', ');
      return bad(`Akademik takvime göre yaz stajı başvuruları şu aralıklarda yapılabiliyor: ${list}. Bugün (${trDate(ctx.today)}) bu aralığın dışında.`);
    }
    return ok();
  },

  E04(ctx) {
    const start = ctx.form.startDate;
    if (isValidStartDay(start, ctx.holidays)) return ok();
    return bad(
      `Staj başlangıç tarihiniz ${trDate(start)} bir ${gunAdi(start)}. Stajlar olağanüstü bir durum yoksa Pazartesi başlar; olağanüstü bir durum varsa gerekçenizi yazın.`,
    );
  },

  E05(ctx) {
    if (ctx.approvedInternshipNos.includes(ctx.form.internshipNo)) return bad(`Staj-${ctx.form.internshipNo} için daha önce onaylanmış bir başvurunuz var.`);
    return ok();
  },

  E06(ctx) {
    const { startDate, endDate, internshipType } = ctx.form;
    const semester = ctx.calendar.find(
      (e) => (e.kind === 'guz_donemi' || e.kind === 'bahar_donemi') && rangesOverlap(startDate, endDate, e.start, e.end),
    );
    if (internshipType === 'yaz') {
      if (semester)
        return bad(`Staj tarihleriniz ${semester.title} (${semester.academicYear}) içine denk geliyor; staj türü "dönem içi" seçilmeli ve EK-1A kullanılmalıdır.`);
      return { status: 'uygulanmaz' };
    }
    const problems: string[] = [];
    if (!semester) problems.push('Staj tarihleriniz yarıyıl dışında; staj türü "yaz" seçilmeli ve EK-1 kullanılmalıdır.');
    const donemler = ctx.calendar.filter((e) => e.kind === 'staj_basvuru_donem_ici');
    if (donemler.length && !donemler.some((d) => d.start <= startDate && endDate <= d.end))
      problems.push(`Dönem içi staj bir yarıyılın içinde kalmalı (${donemler.map((d) => `${trDate(d.start)}–${trDate(d.end)}`).join(', ')}).`);
    const days = ctx.form.selectedWeekdays ?? [];
    if (days.length < 3) problems.push(`Dönem içi stajda haftada en az 3 gün seçilmelidir (seçilen: ${days.length}).`);
    const exams = ctx.calendar.filter((e) => ['ara_sinav', 'final', 'butunleme'].includes(e.kind) && rangesOverlap(startDate, endDate, e.start, e.end));
    if (exams.length) problems.push(`Staj tarihleriniz ${exams.map((e) => `${e.title} (${trDate(e.start)}–${trDate(e.end)})`).join(', ')} ile çakışıyor.`);
    return problems.length ? bad(problems.join(' ')) : ok();
  },

  // EK-3 xlsx yapısı (EK-2 ve evraklar arası tutarlılık modelde)
  async E07(ctx) {
    const doc = ctx.documents.find((d) => d.kind === 'ek3');
    if (!doc) return { status: 'uygulanmaz' };
    try {
      const rows = (await openXlsx(await readFile(doc.path))).sheets[0]?.rows ?? [];
      if (rows.length < 2) return bad('EK-3 Excel dosyasında başlık ve öğrenci satırı bulunamadı.');
      const row = findEk3Row(rows, ctx.form);
      const differs = row ? ek3Mismatches(row, ctx.form) : [];
      if (differs.length) return bad(`EK-3 satırınız başvuru formuyla tutmuyor: ${differs.join(', ')}. Excel'i ya da formu düzeltin.`);
      return ok();
    } catch {
      return bad('EK-3 dosyası açılamadı; şablondaki .xlsx dosyasını bozmadan doldurup yükleyin.');
    }
  },

  E09(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    const e = ctx.ek1Fields;
    if (!e) return UNREAD;
    if (isBlank(e.yetkili_ad_soyad) || isBlank(e.ad_soyad)) return { status: 'uygulanmaz' };
    const a = surname(String(e.ad_soyad));
    const b = surname(String(e.yetkili_ad_soyad));
    if (a && a === b)
      return bad(`Yetkili (${String(e.yetkili_ad_soyad).trim()}) ile öğrencinin soyadı aynı; olası akrabalık için komisyon kontrol etmeli.`, 'uyari');
    return ok();
  },

  E10(ctx) {
    if (!formDoc(ctx)) return NO_FORM;
    const e = ctx.ek1Fields;
    if (!e) return UNREAD;
    if (!isBlank(e.komisyon_onay_alani))
      return bad(`Bölüm Staj Komisyonu onay alanı doldurulmuş (${show(e.komisyon_onay_alani)}). Bu alanı yalnızca komisyon doldurur; boş bir formla yeniden yükleyin.`);
    return ok();
  },
};
