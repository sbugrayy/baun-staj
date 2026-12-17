/**
 * EK-1 Denetim Kuralları (Bilgisayar Mühendisliği Staj Komisyonu, KDYS.FR.0296,
 * sürüm 1, 17.10.2026) "Ortak tanımlar" bölümünün kodla karşılığı.
 *
 * Bu fonksiyonlar "Kuralla karar" maddelerinde kullanılır: model alandaki değeri
 * okur, karar burada kesin kuralla verilir.
 */
import { addDays, type IsoDate, isValidIso } from './dates.js';

/** Hiçbir şey yazılmamışsa ya da yalnızca "-", "—" veya "yok" yazılmışsa alan boştur. */
export function isBlank(v: unknown): boolean {
  if (v == null) return true;
  const t = String(v).trim().toLocaleLowerCase('tr-TR');
  return t === '' || t === '-' || t === '—' || t === '–' || t === 'yok';
}

/** E/H alanı: E, H, Evet, Hayır doğrudur. Boşsa ya da başka bir şeyse null. */
export function parseEH(v: unknown): 'E' | 'H' | null {
  if (isBlank(v)) return null;
  const t = String(v).trim().toLocaleUpperCase('tr-TR').replace(/[.\s]/g, '');
  if (t === 'E' || t === 'EVET') return 'E';
  if (t === 'H' || t === 'HAYIR') return 'H';
  return null;
}

const AYLAR = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];
const fold = (s: string) =>
  s.toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');

/**
 * Tarih biçimi: sıra gün, ay, yıl. Ayraç nokta, eğik çizgi ya da tire.
 * Ay yazıyla da yazılabilir ("3 Ağustos 2026"). Takvimde var olmalı.
 */
export function parseDenetimDate(v: unknown): IsoDate | null {
  if (isBlank(v)) return null;
  const t = String(v).trim();
  let m = /^(\d{1,2})\s*([./-])\s*(\d{1,2})\s*\2\s*(\d{4})$/.exec(t);
  let d: string, mo: string, y: string;
  if (m) {
    [d, mo, y] = [m[1]!, m[3]!, m[4]!];
  } else {
    m = /^(\d{1,2})\s+(\p{L}+)\s+(\d{4})$/u.exec(t);
    if (!m) return null;
    const idx = AYLAR.findIndex((a) => fold(a) === fold(m![2]!));
    if (idx < 0) return null;
    [d, mo, y] = [m[1]!, String(idx + 1), m[3]!];
  }
  const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isValidIso(iso) ? iso : null;
}

/** E-posta biçimi: tek @, öncesi boş değil, alan adında nokta, boşluk yok. */
export function isDenetimEmail(v: unknown): boolean {
  if (isBlank(v)) return false;
  const t = String(v).trim();
  if (/\s/.test(t)) return false;
  const parts = t.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts as [string, string];
  return local.length > 0 && /^[^.]+(\.[^.]+)+$/.test(domain);
}

export type PhoneKind = 'sabit' | 'cep' | '850' | '444';

/**
 * Telefon biçimi: boşluk, tire, parantez atılır; baştaki +90, 90 ya da 0 atılır.
 * Kalan 10 hane: sabit hat 2/3/4, cep 5 ya da 850 ile başlar; ya da 444 ile başlayan 7 hane.
 */
export function classifyPhone(v: unknown): PhoneKind | null {
  if (isBlank(v)) return null;
  let d = String(v).replace(/[\s\-()./]/g, '');
  if (!/^\+?\d+$/.test(d)) return null;
  if (d.startsWith('+90')) d = d.slice(3);
  else if (d.startsWith('90') && d.length === 12) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 7 && d.startsWith('444')) return '444';
  if (d.length !== 10) return null;
  if (d.startsWith('850')) return '850';
  if (d[0] === '5') return 'cep';
  if ('234'.includes(d[0]!)) return 'sabit';
  return null;
}

/** Bir alana birden fazla numara yazılmış olabilir ("0266 ... / 0532 ..."). */
export function splitPhones(v: unknown): string[] {
  if (isBlank(v)) return [];
  return String(v)
    .split(/[,;/|]|\s+veya\s+|\s+ya da\s+|\n/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Dahili numara: 2–6 haneli kısa numara (ör. "10116", "dahili 245"). */
export function isExtension(v: unknown): boolean {
  if (isBlank(v)) return false;
  const t = String(v).toLocaleLowerCase('tr-TR').replace(/dahili|dah\.?|ext\.?|:/g, '').replace(/[\s-]/g, '');
  return /^\d{2,6}$/.test(t);
}

/** Öğrenci numarası: YYYY13709NNN, 12 hane, giriş yılı 2015..bu yıl. */
export function checkStudentNo(v: unknown, currentYear: number): { ok: true } | { ok: false; reason: string } {
  const t = String(v ?? '').replace(/\s/g, '');
  if (!/^\d+$/.test(t)) return { ok: false, reason: 'yalnızca rakamdan oluşmalı' };
  if (t.length !== 12) return { ok: false, reason: `12 hane olmalı (${t.length} hane yazılmış)` };
  if (t.slice(4, 9) !== '13709') return { ok: false, reason: '5–9. haneler 13709 (birinci öğretim, Mühendislik Fakültesi, Bilgisayar Mühendisliği) olmalı' };
  const y = Number(t.slice(0, 4));
  if (y < 2015 || y > currentYear) return { ok: false, reason: `giriş yılı (${y}) 2015 ile ${currentYear} arasında olmalı; bölüm 2015'te öğrenci almaya başladı` };
  return { ok: true };
}

const UNVANLAR = new Set(
  ['prof', 'doç', 'doc', 'dr', 'öğr', 'ogr', 'gör', 'gor', 'üyesi', 'uyesi', 'arş', 'ars', 'uzm', 'av', 'müh', 'muh', 'yük', 'yuk', 'mim', 'ecz', 'op', 'dt', 'öğretim', 'görevlisi', 'elk', 'mak', 'bilg', 'bil', 'end'],
);

/**
 * Ad soyad: boş değil, yalnız harf ve boşluk, en az iki sözcük, her sözcük en az iki harf.
 * `yetkili` ise (madde 15) unvanlar ("Doç. Dr.") ve noktalı tek harf kısaltmaları ("H.") kabul edilir.
 */
export function checkPersonName(v: unknown, opts: { yetkili?: boolean } = {}): { ok: true } | { ok: false; reason: string } {
  if (isBlank(v)) return { ok: false, reason: 'alan boş' };
  let words = String(v).trim().split(/\s+/);
  if (opts.yetkili) {
    // Unvanları at ("Doç.", "Dr.", "Öğr.Gör." gibi bitişik yazımlar dahil)
    words = words.flatMap((w) => w.split(/(?<=\.)(?=\p{L})/u)).filter((w) => !(w.endsWith('.') && UNVANLAR.has(w.slice(0, -1).toLocaleLowerCase('tr-TR'))));
  }
  const names = words.filter((w) => !(opts.yetkili && /^\p{L}\.$/u.test(w)));
  for (const w of words) {
    if (opts.yetkili && /^\p{L}\.$/u.test(w)) continue;
    if (!/^\p{L}+$/u.test(w)) return { ok: false, reason: `"${w}" harf dışında karakter içeriyor` };
    if ([...w].length < 2) return { ok: false, reason: `"${w}" tek harf; Türkçede tek harfli ad yoktur` };
  }
  if (words.length < 2 || names.length < 1) return { ok: false, reason: 'ad ve soyad olmak üzere en az iki sözcük olmalı' };
  return { ok: true };
}

/** "12345678901 / T.C." gibi eklerle yazılmış kimlik numarasından rakamları ayırır. */
export function parseNationalIdField(v: unknown): string {
  const m = /^\s*([\d\s]+)/.exec(String(v ?? ''));
  return m ? m[1]!.replace(/\s/g, '') : '';
}

/** Yaz stajı her zaman 20 iş günüdür (madde 26). */
export const YAZ_STAJI_IS_GUNU = 20;

/** Belgenin yükleme tarihi staj başlangıcından en az bu kadar gün önce olmalı (madde 21). */
export const TESLIM_EN_AZ_GUN = 20;

/** Madde 21: en geç bu tarihte yüklenmiş olmalı. */
export function sonTeslimGunu(start: IsoDate): IsoDate {
  return addDays(start, -TESLIM_EN_AZ_GUN);
}

/**
 * Denetim kurallarındaki "Yaz stajı yapılabilecek dönem" tablosu: bahar bütünleme
 * sınavlarının bittiği günün ertesinden sonraki güz yarıyılının başlangıcından önceki
 * güne kadar. Onaylı akademik takvim yoksa bu tablo kullanılır.
 */
export interface YazStajDonemi {
  yil: number;
  egitimYili: string;
  butunlemeBitis: IsoDate;
  guzBaslangic: IsoDate | null;
}

export const YAZ_STAJ_DONEMLERI: YazStajDonemi[] = [
  { yil: 2023, egitimYili: '2022-2023', butunlemeBitis: '2023-07-07', guzBaslangic: '2023-10-02' },
  { yil: 2024, egitimYili: '2023-2024', butunlemeBitis: '2024-06-14', guzBaslangic: '2024-09-09' },
  { yil: 2025, egitimYili: '2024-2025', butunlemeBitis: '2025-06-20', guzBaslangic: '2025-09-22' },
  { yil: 2026, egitimYili: '2025-2026', butunlemeBitis: '2026-07-14', guzBaslangic: '2026-09-14' },
  { yil: 2027, egitimYili: '2026-2027', butunlemeBitis: '2027-07-02', guzBaslangic: null },
];

/** EK-1/EK-1A'dan modelin okuduğu alanlar (madde numaraları denetim kurallarındaki gibi). */
export const EK1_FIELDS = {
  belge_sag_ust: 'Sağ üst köşedeki ibare (ör. "EK-1", "EK-1A")',
  belge_baslik: 'Formun başlığı (ör. "ZORUNLU STAJ KABUL FORMU (Yaz stajı)")',
  ogrenci_no: 'Öğrenci numarası (m.1)',
  ad_soyad: 'Öğrencinin adı soyadı (m.2)',
  tc_kimlik_no: 'T.C./yabancı kimlik numarası, yanındaki ekleriyle birlikte (m.3)',
  uyruk: 'Uyruk (yazılmışsa)',
  ogrenci_eposta: 'Öğrencinin e-posta adresi (m.4)',
  ogrenci_telefon: 'Öğrencinin telefonu (m.4)',
  firma_adi: 'Staj yapılan yerin adı; alana kaşe basılmışsa kaşedeki firma adı (m.5)',
  faaliyet_alani: 'Faaliyet alanı (m.6)',
  firma_telefon: 'Firmanın telefonu, birden fazlaysa hepsi (m.7)',
  firma_eposta: 'Firmanın e-posta adresi (m.8)',
  calisan_sayisi: 'Çalışan sayısı, yazıldığı gibi (m.9)',
  muhendis_sayisi: 'Mühendis sayısı ve alanları, yazıldığı gibi (m.10)',
  yurt_disi: 'Yurt dışı stajı alanı, yazıldığı gibi (m.11)',
  baslama_tarihi: 'Staj başlama tarihi, yazıldığı gibi (m.12)',
  bitis_tarihi: 'Staj bitiş tarihi, yazıldığı gibi (m.12)',
  cumartesi: 'Cumartesi çalışma alanı, yazıldığı gibi (m.13)',
  ucret: 'Ücret alıyor mu alanı, yazıldığı gibi (m.14)',
  gun_sayisi: '"Yapacağı Staj Türü ve Gün Sayısı" alanı, yazıldığı gibi (m.26)',
  yetkili_ad_soyad: 'İşveren/yetkilinin adı soyadı; isim kaşesindeki ad da olabilir (m.15)',
  yetkili_unvan: 'Yetkilinin görev unvanı; kaşedeki unvan da olabilir (m.16)',
  yetkili_eposta: 'Yetkilinin e-postası (m.17)',
  yetkili_telefon: 'Yetkilinin telefonu (m.18)',
  onay_tarihi: 'Öğrencinin onayı kısmındaki tarih (m.21)',
  firma_kasesi_var: 'Staj yapılan yerin bölümüne kaşe basılmış mı (true/false)',
  firma_kasesi_telefon: 'O kaşede yazan telefon (yoksa boş)',
  firma_kasesi_eposta: 'O kaşede yazan e-posta (yoksa boş)',
  yetkili_kasesi_var: 'İşveren/yetkili bölümünde (İmza/Kaşe kutusu) kaşe var mı (true/false)',
  yetkili_kasesi_telefon: 'O kaşede yazan telefon (yoksa boş)',
  yetkili_kasesi_eposta: 'O kaşede yazan e-posta (yoksa boş)',
  kasedeki_firma_adi: 'İmza/Kaşe kutusundaki kaşede yazan kurum adı (yoksa boş)',
  komisyon_onay_alani: 'Bölüm Staj Komisyonu onay alanında yazan/işaretlenen her şey (boşsa boş)',
} as const;

export type Ek1FieldKey = keyof typeof EK1_FIELDS;
export type Ek1Fields = Partial<Record<Ek1FieldKey, string | boolean | null>>;
