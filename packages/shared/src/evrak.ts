/**
 * Öğrencinin indireceği staj evrakı. Kaynak: https://ceng.balikesir.edu.tr/staj (2026-12-17'de okundu).
 *
 * EK-1, EK-1A ve EK-2 bölüm sayfasında tek tek dosya olarak değil, üniversitenin Kalite Doküman Yönetim
 * Sistemi (KDYS) form listesine bağlantı olarak verilir; orada doküman koduyla aranır. Bağlantılar
 * değiştiğinde yalnızca bu dosya güncellenir (sohbet asistanı da bu listeyi kullanabilir).
 */

export const EVRAK_SOURCE_URL = 'https://ceng.balikesir.edu.tr/staj';
export const KDYS_FORMS_URL = 'https://kalite.balikesir.edu.tr/formlar';
export const EVRAK_CHECKED_AT = '2026-12-17';

export type EvrakGroup = 'basvuru' | 'staj_sonu' | 'bilgi';

export interface EvrakItem {
  /** Kısa ad (EK-1, Defter...). */
  code: string;
  title: string;
  /** KDYS doküman kodu ya da dosya türü. */
  docNo?: string;
  group: EvrakGroup;
  /** Ne zaman, kim için gerekir. */
  when: string;
  /** İndirme bağlantısı; KDYS formlarında form listesi sayfası. */
  url?: string;
  /** Dosya türü (pdf, docx, xlsx) ya da 'kdys' (listeden doküman koduyla aranır). */
  format?: 'pdf' | 'docx' | 'xlsx' | 'kdys' | 'form' | 'sayfa';
  /** Sistemde başvuruya yüklenirken kullanılan belge türü. */
  uploadKind?: 'ek1' | 'ek1a' | 'ek2' | 'ek3' | 'transkript';
}

export const EVRAK_GROUP_LABELS: Record<EvrakGroup, string> = {
  basvuru: 'Başvuru evrakı',
  staj_sonu: 'Staj sonunda',
  bilgi: 'Yönerge ve rehberler',
};

const U = 'https://baunwebapi.balikesir.edu.tr/uploads';

export const EVRAK: EvrakItem[] = [
  {
    code: 'EK-1',
    title: 'Yaz Stajı Zorunlu Staj Kabul Formu',
    docNo: 'KDYS.FR.0296',
    group: 'basvuru',
    when: 'Yaz döneminde yapılan her staj için. İşyeri imzalar ve kaşeler.',
    url: KDYS_FORMS_URL,
    format: 'kdys',
    uploadKind: 'ek1',
  },
  {
    code: 'EK-1A',
    title: 'Dönem İçi Zorunlu Staj Kabul Formu',
    docNo: 'KDYS.FR.0297',
    group: 'basvuru',
    when: 'Güz ya da bahar yarıyılı içinde yapılan staj için.',
    url: KDYS_FORMS_URL,
    format: 'kdys',
    uploadKind: 'ek1a',
  },
  {
    code: 'EK-2',
    title: 'Staj Ücretlerine İşsizlik Fonu Katkısı Öğrenci İşveren Bilgi Formu',
    docNo: 'KDYS.FR.0298',
    group: 'basvuru',
    when: 'Yalnızca ücretli stajda (kamu kurumları hariç).',
    url: KDYS_FORMS_URL,
    format: 'kdys',
    uploadKind: 'ek2',
  },
  {
    code: 'EK-3',
    title: 'Staj Ücretleri İşsizlik Fonu Katkısı Başvuru Evrakı (Katkı Listesi)',
    docNo: 'Excel',
    group: 'basvuru',
    when: 'Her başvuruda; şablonun sütunlarını bozmadan, tek satır olarak doldurun.',
    url: `${U}/1767788265426.xlsx`,
    format: 'xlsx',
    uploadKind: 'ek3',
  },
  {
    code: 'Transkript',
    title: 'OBS Transkripti (e-imzalı ya da ıslak imzalı)',
    docNo: 'OBS',
    group: 'basvuru',
    when: 'Dönem içi stajda; devam zorunluluğu olmadığını göstermek için. OBS’den alınır.',
    format: 'sayfa',
    uploadKind: 'transkript',
  },
  {
    code: 'Zorunluluk',
    title: 'Staj Zorunluluk Belgesi',
    docNo: 'PDF',
    group: 'basvuru',
    when: 'İşyeri stajın zorunlu olduğunu gösteren belge isterse.',
    url: `${U}/1737451599930.pdf`,
    format: 'pdf',
  },
  {
    code: 'Kapak',
    title: 'Staj Dosyası Kapağı',
    docNo: 'Word',
    group: 'staj_sonu',
    when: 'Staj defterinin ilk sayfası.',
    url: `${U}/1737451725959.docx`,
    format: 'docx',
  },
  {
    code: 'Defter',
    title: 'Staj Dosyasında Kullanılacak Sayfalar',
    docNo: 'Word',
    group: 'staj_sonu',
    when: 'Her iş günü için tarihli, her sayfası staj sorumlusunca imzalı ve kaşeli. Staj bitince başvurunuzun sayfasından tek PDF olarak yüklenir (taranmış ya da telefonla çekilmiş olabilir). Son teslim: staj bitişinden sonraki ilk 31 Ekim.',
    url: `${U}/1737451849741.docx`,
    format: 'docx',
  },
  {
    code: 'Sicil',
    title: 'Staj Sicil Fişi',
    docNo: 'Word',
    group: 'staj_sonu',
    when: 'İşyeri doldurur, kapalı zarfa koyup kaşeler. Zarfı açmadan staj komisyonuna teslim edin; sisteme komisyon yükler.',
    url: `${U}/1737451671710.docx`,
    format: 'docx',
  },
  {
    code: 'El kitabı',
    title: 'Staj El Kitabı',
    group: 'bilgi',
    when: 'Başvurudan değerlendirmeye bütün süreç.',
    url: `${U}/1777569601865.pdf`,
    format: 'pdf',
  },
  {
    code: 'Yönerge',
    title: 'Staj Yönergesi',
    group: 'bilgi',
    when: 'Staj süreleri, kabul ve değerlendirme kuralları.',
    url: `${U}/1737451478850.pdf`,
    format: 'pdf',
  },
];
