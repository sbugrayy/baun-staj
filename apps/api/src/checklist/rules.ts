import {
  type ApplicationForm,
  computeEndDate,
  countWorkdays,
  DOCUMENT_LABELS,
  donemIciBasvuruSonGunu,
  type DocumentKind,
  type FindingStatus,
  gunAdi,
  type Holiday,
  type IsoDate,
  isValidEmail,
  isValidForeignId,
  isValidStartDay,
  isValidTckn,
  normalizeTrMobile,
  rangesOverlap,
  type Severity,
  STAJ_EN_AZ_GUN,
  STAJ_GUN_SAYISI,
  trDate,
} from '@baun-staj/shared';
import { readXlsx } from '../lib/documents.js';

export interface CalendarEvent {
  academicYear: string;
  kind: string;
  title: string;
  start: IsoDate;
  end: IsoDate;
}

export interface CheckContext {
  form: ApplicationForm;
  user: { fullName: string; studentNo: string | null; department: string };
  documents: { kind: DocumentKind; mimeType: string; path: string }[];
  holidays: Holiday[];
  calendar: CalendarEvent[];
  /** Öğrencinin daha önce komisyonca onaylanmış staj numaraları (I, II). */
  approvedInternshipNos: string[];
  today: IsoDate;
}

export interface RuleOutcome {
  status: Exclude<FindingStatus, 'uygulanmaz'> | 'uygulanmaz';
  message?: string;
  /** Maddenin YAML'daki önemini bu bulgu için değiştirir (ör. ÖNERİ niteliğindeki alt kural). */
  severity?: Severity;
}

export type Rule = (ctx: CheckContext) => RuleOutcome | Promise<RuleOutcome>;

const ok: RuleOutcome = { status: 'gecti' };
const has = (ctx: CheckContext, k: DocumentKind) => ctx.documents.some((d) => d.kind === k);
const trLower = (s: string) => s.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();

function workdayOpts(ctx: CheckContext) {
  return {
    saturday: ctx.form.saturdayIncluded,
    holidays: ctx.holidays,
    selectedWeekdays: ctx.form.internshipType === 'donem_ici' ? ctx.form.selectedWeekdays : undefined,
  };
}

/**
 * Kural motoruyla (LLM olmadan) kesin olarak doğrulanabilen maddeler.
 * Burada olmayan maddeler belge içeriğine dayanır ve LLM sağlayıcısına gider.
 */
export const RULES: Record<string, Rule> = {
  // Zorunlu evrak seti
  G01(ctx) {
    const missing: DocumentKind[] = [];
    const formKind: DocumentKind = ctx.form.internshipType === 'yaz' ? 'ek1' : 'ek1a';
    if (!has(ctx, 'ek1') && !has(ctx, 'ek1a')) missing.push(formKind);
    if (!has(ctx, 'ek3')) missing.push('ek3');
    if (ctx.form.isPaid && !ctx.form.isPublicInstitution && !has(ctx, 'ek2')) missing.push('ek2');
    if (ctx.form.internshipType === 'donem_ici' && !has(ctx, 'transkript')) missing.push('transkript');
    if (missing.length === 0) return ok;
    const why: string[] = [];
    if (missing.includes('ek2')) why.push('Ücretli stajda EK-2 zorunludur.');
    if (missing.includes('transkript')) why.push('Dönem içi stajda devam zorunluluğu olmadığını gösteren transkript zorunludur.');
    return {
      status: 'hata',
      message: `Başvurunuzda ${missing.map((m) => DOCUMENT_LABELS[m]).join(', ')} bulunamadı. ${why.join(' ')} Lütfen eksik belgeyi yükleyip tekrar gönderin.`.trim(),
    };
  },

  // Doğru form türü: tarih aralığı yarıyıl içindeyse dönem içi
  G02(ctx) {
    const { startDate, endDate, internshipType } = ctx.form;
    const semester = ctx.calendar.find(
      (e) => (e.kind === 'guz_donemi' || e.kind === 'bahar_donemi') && rangesOverlap(startDate, endDate, e.start, e.end),
    );
    const expected = semester ? 'donem_ici' : 'yaz';
    const problems: string[] = [];
    if (expected !== internshipType) {
      problems.push(
        semester
          ? `Staj tarihleriniz ${semester.title} (${semester.academicYear}) içine denk geliyor; staj türü "dönem içi" seçilmeli ve EK-1A kullanılmalıdır.`
          : 'Staj tarihleriniz yarıyıl dışında; staj türü "yaz" seçilmeli ve EK-1 kullanılmalıdır.',
      );
    }
    if (internshipType === 'yaz' && has(ctx, 'ek1a') && !has(ctx, 'ek1')) problems.push('Yaz stajı için EK-1A değil EK-1 yüklenmelidir.');
    if (internshipType === 'donem_ici' && has(ctx, 'ek1') && !has(ctx, 'ek1a'))
      problems.push('Dönem içi staj için EK-1 değil EK-1A yüklenmelidir.');
    return problems.length ? { status: 'hata', message: problems.join(' ') } : ok;
  },

  // Dosyalar doğru alanda ve staj türüyle uyumlu
  F03(ctx) {
    if (has(ctx, 'ek1') && has(ctx, 'ek1a')) return { status: 'hata', message: 'EK-1 ve EK-1A birlikte yüklenmiş; staj türünüze uygun olanı bırakın.' };
    if (has(ctx, 'ek1a') && !has(ctx, 'transkript')) return { status: 'hata', message: 'EK-1A yüklediniz ancak transkript yüklemediniz.' };
    const ek3 = ctx.documents.find((d) => d.kind === 'ek3');
    if (ek3 && ek3.mimeType !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      return { status: 'hata', message: 'EK-3 alanına Excel (.xlsx) dosyası yüklenmelidir.' };
    return ok;
  },

  O01(ctx) {
    const id = ctx.form.nationalId.replace(/\s/g, '');
    if (isValidTckn(id) || isValidForeignId(id)) return ok;
    return { status: 'hata', message: `T.C. Kimlik No (${id}) geçerli değil. 11 haneli olmalı, 0 ile başlamamalı ve doğrulama hanelerini geçmeli.` };
  },

  O02(ctx) {
    const birth = ctx.form.birthDate;
    const age = Number(ctx.today.slice(0, 4)) - Number(birth.slice(0, 4)) - (ctx.today.slice(5) < birth.slice(5) ? 1 : 0);
    if (age < 17 || age > 60)
      return { status: 'hata', severity: 'uyari', message: `Doğum tarihi ${trDate(birth)} ile yaşınız ${age} görünüyor; lütfen tarihi kontrol edin.` };
    return ok;
  },

  O03(ctx) {
    const problems: string[] = [];
    if (trLower(ctx.form.fullName) !== trLower(ctx.user.fullName))
      problems.push(`Formdaki ad soyad (${ctx.form.fullName}) okul hesabınızdaki adla (${ctx.user.fullName}) aynı değil.`);
    if (ctx.user.studentNo && ctx.form.studentNo !== ctx.user.studentNo)
      problems.push(`Formdaki öğrenci numarası (${ctx.form.studentNo}) hesabınızdaki numarayla (${ctx.user.studentNo}) aynı değil.`);
    if (ctx.user.department !== 'Bilgisayar Mühendisliği') problems.push('Sistem yalnızca Bilgisayar Mühendisliği öğrencileri içindir.');
    return problems.length ? { status: 'hata', message: problems.join(' ') } : ok;
  },

  O04(ctx) {
    const problems: string[] = [];
    if (!normalizeTrMobile(ctx.form.phone)) problems.push(`Telefon numarası (${ctx.form.phone}) 05XX XXX XX XX biçiminde bir cep telefonu olmalı.`);
    if (!isValidEmail(ctx.form.email)) problems.push(`E-posta adresi (${ctx.form.email}) geçerli değil.`);
    return problems.length ? { status: 'hata', message: problems.join(' ') } : ok;
  },

  O05(ctx) {
    if (ctx.approvedInternshipNos.includes(ctx.form.internshipNo))
      return { status: 'hata', message: `Staj-${ctx.form.internshipNo} için daha önce onaylanmış bir başvurunuz var.` };
    return ok;
  },

  T01(ctx) {
    const start = ctx.form.startDate;
    if (isValidStartDay(start, ctx.holidays)) return ok;
    return {
      status: 'hata',
      message: `Staj başlangıç tarihiniz ${trDate(start)} bir ${gunAdi(start)}. Stajlar olağanüstü bir durum yoksa Pazartesi başlamalıdır. Tarihi değiştirin ya da olağanüstü durumu gerekçe olarak yazın.`,
    };
  },

  T02(ctx) {
    const { startDate, endDate, declaredDays } = ctx.form;
    if (endDate < startDate) return { status: 'hata', message: 'Bitiş tarihi başlangıç tarihinden önce olamaz.' };
    const opts = workdayOpts(ctx);
    const { count, skippedHolidays } = countWorkdays(startDate, endDate, opts);
    const tatiller = skippedHolidays.length ? skippedHolidays.map((h) => `${trDate(h.date)} ${h.name}`).join(', ') : 'yok';
    const target = Math.min(declaredDays, STAJ_GUN_SAYISI);
    const suggested = target > 0 ? trDate(computeEndDate(startDate, target, opts)) : '-';
    const base = `${trDate(startDate)}–${trDate(endDate)} arasında ${count} iş günü var (sayılmayan resmi tatiller: ${tatiller}). Formda ${declaredDays} gün yazıyor.`;
    if (declaredDays > STAJ_GUN_SAYISI)
      return { status: 'hata', message: `${base} Bir staj ${STAJ_GUN_SAYISI} iş gününü geçemez.` };
    if (declaredDays < STAJ_EN_AZ_GUN)
      return { status: 'hata', message: `${base} Bir staj ${STAJ_EN_AZ_GUN} günden az olamaz.` };
    if (count < declaredDays)
      return { status: 'hata', message: `${base} Staj süresi eksik kalıyor; bitiş tarihini ${suggested} olarak güncelleyin.` };
    if (count - declaredDays > 1)
      return { status: 'hata', severity: 'uyari', message: `${base} Beyan ettiğinizden fazla gün görünüyor; bitiş tarihi ${suggested} olmalı.` };
    return ok;
  },

  // Başvuru penceresi: akademik takvimden türetilen ve komisyonca onaylanan 'staj_*' kayıtları
  T03(ctx) {
    const { startDate, endDate } = ctx.form;
    if (ctx.form.internshipType === 'donem_ici') {
      const donemler = ctx.calendar.filter((e) => e.kind === 'staj_basvuru_donem_ici');
      if (donemler.length === 0)
        return { status: 'kontrol_edilemedi', message: 'Dönem içi staj için onaylı akademik takvim yok; komisyon kontrol etmeli.' };
      const donem = donemler.find((d) => d.start <= startDate && endDate <= d.end);
      if (!donem)
        return {
          status: 'hata',
          message: `Dönem içi staj bir yarıyılın içinde kalmalı. Takvimdeki dönemler: ${donemler.map((d) => `${trDate(d.start)}–${trDate(d.end)}`).join(', ')}.`,
        };
      const sonGun = donemIciBasvuruSonGunu(startDate);
      if (ctx.today > sonGun)
        return {
          status: 'hata',
          message: `Dönem içi staj başvurusu, stajın başlayacağı aydan önceki ayın 10'una kadar yapılır. ${trDate(startDate)} tarihinde başlayan staj için son gün ${trDate(sonGun)} idi; başlangıç tarihini ileri alın.`,
        };
      return ok;
    }

    const windows = ctx.calendar.filter((e) => e.kind === 'staj_basvuru_yaz');
    if (windows.length === 0)
      return { status: 'kontrol_edilemedi', message: 'Yaz stajı için onaylı başvuru penceresi henüz yok; komisyon kontrol etmeli.' };
    const current = windows.find((w) => w.start <= ctx.today && ctx.today <= w.end);
    // Eğitim-öğretim yılı Eylül'de başlar
    const y = Number(ctx.today.slice(0, 4)) - (Number(ctx.today.slice(5, 7)) >= 9 ? 0 : 1);
    const buYil = `${y}-${y + 1}`;
    if (!current && !windows.some((w) => w.academicYear === buYil))
      return { status: 'kontrol_edilemedi', message: `${buYil} akademik takvimi henüz komisyonca onaylanmadı; başvuru penceresi komisyon tarafından kontrol edilecek.` };
    if (!current) {
      const list = windows.map((w) => `${w.academicYear}: ${trDate(w.start)}–${trDate(w.end)}`).join(', ');
      return { status: 'hata', message: `Akademik takvime göre yaz stajı başvuruları şu aralıklarda yapılabiliyor: ${list}. Bugün (${trDate(ctx.today)}) bu aralığın dışında.` };
    }
    const donem = ctx.calendar.find((e) => e.kind === 'staj_yaz_donemi' && e.academicYear === current.academicYear);
    if (donem && (startDate < donem.start || endDate > donem.end))
      return {
        status: 'hata',
        message: `Akademik takvime (${current.academicYear}) göre yaz stajı başvuruları ${trDate(current.start)}–${trDate(current.end)} arasında yapılabiliyor ve stajınız en erken ${trDate(donem.start)} tarihinde başlayıp en geç ${trDate(donem.end)} tarihinde bitmeli. Lütfen tarihleri buna göre düzenleyin.`,
      };
    return ok;
  },

  T04(ctx) {
    const { startDate, endDate } = ctx.form;
    const hard = ctx.calendar.filter((e) => ['ara_sinav', 'final'].includes(e.kind) && rangesOverlap(startDate, endDate, e.start, e.end));
    if (hard.length)
      return {
        status: 'hata',
        message: `Staj tarihleriniz ${hard.map((e) => `${e.title} (${trDate(e.start)}–${trDate(e.end)})`).join(', ')} ile çakışıyor. Sınav dönemlerinde staj yapılamaz; lütfen tarihleri değiştirin.`,
      };
    const soft = ctx.calendar.filter((e) => ['butunleme', 'tek_ders', 'yaz_okulu'].includes(e.kind) && rangesOverlap(startDate, endDate, e.start, e.end));
    if (soft.length)
      return {
        status: 'hata',
        severity: 'uyari',
        message: `Staj tarihleriniz ${soft.map((e) => `${e.title} (${trDate(e.start)}–${trDate(e.end)})`).join(', ')} ile çakışıyor. Bu sınavlara giriyor ya da yaz okuluna katılıyorsanız bu tarihlerde staj yapamazsınız.`,
      };
    return ok;
  },

  T05(ctx) {
    if (ctx.form.internshipType !== 'donem_ici') return { status: 'uygulanmaz' };
    const days = ctx.form.selectedWeekdays ?? [];
    if (days.length < 3) return { status: 'hata', message: `Dönem içi stajda haftada en az 3 gün seçilmelidir (seçilen: ${days.length}).` };
    return ok; // ders programı çakışması transkript/ders programı verisi gelince eklenecek
  },

  // EK-3 xlsx yapısı: açılabiliyor ve dolu mu
  async U02(ctx) {
    const doc = ctx.documents.find((d) => d.kind === 'ek3');
    if (!doc) return { status: 'uygulanmaz' };
    try {
      const x = await readXlsx(doc.path);
      if (x.rows.length < 2) return { status: 'hata', message: 'EK-3 Excel dosyasında başlık ve öğrenci satırı bulunamadı.' };
      return ok;
    } catch {
      return { status: 'hata', message: 'EK-3 dosyası açılamadı; şablondaki .xlsx dosyasını bozmadan doldurup yükleyin.' };
    }
  },
};
