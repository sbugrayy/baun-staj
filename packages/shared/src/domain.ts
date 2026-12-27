import { z } from 'zod';
import { isValidIso } from './dates.js';

export const ROLES = ['ogrenci', 'komisyon', 'danisman', 'staj_burosu'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  ogrenci: 'Öğrenci',
  komisyon: 'Staj Komisyonu',
  danisman: 'Danışman',
  staj_burosu: 'Staj Bürosu',
};

/** Okulun öğrenci e-postası: öğrenci numarası + bu alan adı (Buğra, 2026-12-27). */
export const STUDENT_EMAIL_DOMAIN = 'baun.edu.tr';
/** Okul adresindeki öğrenci numarası; adres `rakamlar@baun.edu.tr` değilse null. */
export const studentNoOf = (email: string): string | null => {
  const [local, domain] = email.split('@');
  return domain === STUDENT_EMAIL_DOMAIN && /^\d+$/.test(local!) ? local! : null;
};

export const APPLICATION_STATUSES = [
  'taslak',
  'on_kontrolde',
  'on_kontrol_hatasi',
  'ai_geri_cevirdi',
  'komisyon_bekliyor',
  'duzeltme_istendi',
  'komisyon_onayladi',
  'komisyon_reddetti',
  'geri_cekildi',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  taslak: 'Taslak',
  on_kontrolde: 'Ön değerlendirme yapılıyor',
  on_kontrol_hatasi: 'Ön kontrol tamamlanamadı',
  ai_geri_cevirdi: 'Ön kontrolde geri çevrildi',
  komisyon_bekliyor: 'Komisyon onayı bekliyor',
  duzeltme_istendi: 'Komisyon düzeltme istedi',
  komisyon_onayladi: 'Komisyon onayladı',
  komisyon_reddetti: 'Komisyon reddetti',
  geri_cekildi: 'Öğrenci geri çekti',
};

export const DOCUMENT_KINDS = ['ek1', 'ek1a', 'ek2', 'ek3', 'transkript'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_LABELS: Record<DocumentKind, string> = {
  ek1: 'EK-1 Zorunlu Staj Kabul Formu (Yaz)',
  ek1a: 'EK-1A Zorunlu Staj Kabul Formu (Dönem İçi)',
  ek2: 'EK-2 İşsizlik Fonu Katkısı Bilgi Formu',
  ek3: 'EK-3 Staj Katkı Listesi (xlsx)',
  transkript: 'OBS Transkripti',
};

export const INTERNSHIP_TYPES = ['yaz', 'donem_ici'] as const;
export type InternshipType = (typeof INTERNSHIP_TYPES)[number];

const isoDate = z.string().refine(isValidIso, 'Geçerli bir tarih girin (YYYY-AA-GG)');

/** Google Form'daki başvuru alanlarının karşılığı. */
export const applicationFormSchema = z
  .object({
    fullName: z.string().trim().min(3, 'Ad soyad girin'),
    birthDate: isoDate,
    nationalId: z.string().trim(),
    studentNo: z.string().trim().min(5, 'Öğrenci numarası girin'),
    phone: z.string().trim(),
    email: z.string().trim(),
    internshipNo: z.enum(['I', 'II']),
    internshipType: z.enum(INTERNSHIP_TYPES),
    isPaid: z.boolean(),
    saturdayIncluded: z.boolean(),
    /** Dönem içi stajda seçilen günler (1=Pzt ... 6=Cmt). */
    selectedWeekdays: z.array(z.number().int().min(1).max(6)).optional(),
    startDate: isoDate,
    endDate: isoDate,
    declaredDays: z.number().int().min(1).max(60),
    companyName: z.string().trim().min(2, 'İşyeri adını girin'),
    isPublicInstitution: z.boolean().default(false),
    isAbroad: z.boolean().default(false),
  })
  .strict();

export type ApplicationForm = z.infer<typeof applicationFormSchema>;

export const kvkkConsentSchema = z.object({ kvkkConsent: z.literal(true) });

export const SEVERITIES = ['engelleyici', 'uyari'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Bir kontrol maddesinin sonucu. */
export type FindingStatus = 'gecti' | 'hata' | 'kontrol_edilemedi' | 'uygulanmaz';

export interface Finding {
  itemId: string;
  title: string;
  severity: Severity;
  status: FindingStatus;
  message?: string;
  /** Bulgunun kaynağı: kural motoru mu, LLM mi. */
  source: 'kural' | 'llm';
  /** Denetim kurallarındaki madde numarası (ör. 21). */
  no?: number;
  /** 'denetim': hocanın EK-1 denetim kuralları; 'ek': bölüm ek kontrolleri. */
  group?: 'denetim' | 'ek';
  /** Karar yöntemi: kural, model, model_pdf, kural_model. */
  method?: string;
}

export type Verdict = 'gecti' | 'geri_cevrildi';

export interface CheckReport {
  verdict: Verdict;
  findings: Finding[];
  model?: string;
  checklistVersion?: string;
  /** Modelin EK-1/EK-1A'dan okuduğu alanlar (komisyon ekranında gösterilir). */
  extracted?: Record<string, unknown>;
  /** PDF iç yapı incelemesi (belge türüne göre). */
  pdf?: Record<string, unknown>;
  createdAt: string;
}
