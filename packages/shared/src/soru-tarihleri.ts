import { addDays, isValidIso, type IsoDate } from './dates.js';
import { foldTr } from './logbook.js';

/**
 * Sohbet asistanı için soru çözümleyici. Tarih hesabı LLM'e bırakılmaz: sorudaki
 * tarihler, gün sayısı ve Cumartesi bilgisi burada kuralla çıkarılır, hesap
 * packages/shared iş günü fonksiyonlarıyla yapılır, LLM yalnız sonucu anlatır.
 */

export type SoruNiyeti = 'basvuru' | 'tatil' | 'bitis' | 'sure' | 'takvim' | 'durum' | 'defter';

export interface SoruTarihleri {
  /** Soruda geçen tarihler, geçtiği sırayla (tekrarsız). */
  tarihler: IsoDate[];
  /** "20 iş günü", "10 gün" gibi açıkça yazılmış gün sayısı. */
  gunSayisi: number | null;
  /** Cumartesi çalışılacağı söylendiyse true, açıkça hariç denildiyse false, hiç geçmiyorsa null. */
  cumartesi: boolean | null;
  niyetler: SoruNiyeti[];
}

const AYLAR = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Yılı yazılmamış tarih ("6 Temmuz") için yıl tahmini: bugünden önce kalıyorsa
 * gelecek yıl (staj soruları ileriye dönüktür), değilse bu yıl.
 */
function yilTahmini(ay: number, gun: number, today: IsoDate): IsoDate | null {
  const y = Number(today.slice(0, 4));
  for (const yil of [y, y + 1]) {
    const iso = `${yil}-${pad(ay)}-${pad(gun)}`;
    if (!isValidIso(iso)) continue;
    // 60 günden eski bir tarih büyük olasılıkla gelecek yılı kastediyor
    if (iso >= addDays(today, -60)) return iso;
  }
  return null;
}

interface Bulgu {
  index: number;
  iso: IsoDate;
}

export function soruyuCozumle(soru: string, today: IsoDate): SoruTarihleri {
  const t = foldTr(soru);
  const bulgular: Bulgu[] = [];
  const kapsanan: [number, number][] = [];
  const ekle = (index: number, len: number, iso: IsoDate | null) => {
    if (!iso || !isValidIso(iso)) return;
    if (kapsanan.some(([a, b]) => index < b && index + len > a)) return;
    kapsanan.push([index, index + len]);
    bulgular.push({ index, iso });
  };

  for (const m of t.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) ekle(m.index!, m[0].length, `${m[1]}-${m[2]}-${m[3]}`);
  for (const m of t.matchAll(/(\d{1,2})[./](\d{1,2})[./](\d{4})/g))
    ekle(m.index!, m[0].length, `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`);
  for (const m of t.matchAll(/(\d{1,2})-(\d{1,2})-(\d{4})/g))
    ekle(m.index!, m[0].length, `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`);
  const ayRe = new RegExp(`(\\d{1,2})\\s+(${AYLAR.join('|')})[a-z']*(?:\\s+(\\d{4}))?`, 'g');
  for (const m of t.matchAll(ayRe)) {
    const gun = Number(m[1]);
    const ay = AYLAR.indexOf(m[2]!) + 1;
    const iso = m[3] ? `${m[3]}-${pad(ay)}-${pad(gun)}` : yilTahmini(ay, gun, today);
    ekle(m.index!, m[0].length, iso);
  }
  // Yılsız sayısal tarih: "6.7", "06/07"
  for (const m of t.matchAll(/(?<![\d.\/])(\d{1,2})[./](\d{1,2})(?![\d.\/])/g)) {
    const gun = Number(m[1]);
    const ay = Number(m[2]);
    if (ay >= 1 && ay <= 12) ekle(m.index!, m[0].length, yilTahmini(ay, gun, today));
  }
  if (/\bbugun\b/.test(t)) ekle(t.indexOf('bugun'), 5, today);
  if (/\byarin\b/.test(t)) ekle(t.indexOf('yarin'), 5, addDays(today, 1));

  bulgular.sort((a, b) => a.index - b.index);
  const tarihler = [...new Set(bulgular.map((b) => b.iso))];

  // Gün sayısı: tarih parçası olmayan "20 iş günü", "20 gün", "20 günlük"
  let gunSayisi: number | null = null;
  for (const m of t.matchAll(/(\d{1,3})\s*(?:is\s*)?gun/g)) {
    if (kapsanan.some(([a, b]) => m.index! >= a && m.index! < b)) continue;
    const n = Number(m[1]);
    if (n >= 1 && n <= 120) {
      gunSayisi = n;
      break;
    }
  }

  let cumartesi: boolean | null = null;
  if (/cumartesi/.test(t)) {
    cumartesi = !/cumartesi[^.?!]{0,25}(haric|degil|yok|calismiyor|calismayacag|calismadan|olmadan|sayilmaz|tatil)|cumartesi(siz|leri tatil)/.test(t);
  }

  const niyetler: SoruNiyeti[] = [];
  if (/basvur|son gun|ne zamana kadar|kac(ina| tarih)/.test(t)) niyetler.push('basvuru');
  if (/tatil|bayram|resmi gun|arife/.test(t)) niyetler.push('tatil');
  if (/bit(er|is|ir|ecek|mesi)|ne zaman (sona|tamam)|sonu|dolar|tamamla/.test(t) || (tarihler.length === 1 && gunSayisi !== null))
    niyetler.push('bitis');
  if (/kac (is )?gun|gun sayisi|kac gun|sayil/.test(t) || tarihler.length >= 2) niyetler.push('sure');
  if (/takvim|ne zaman|hangi tarih|donem|yaz staji|donem ici|sinav|butunleme|final|tarih/.test(t)) niyetler.push('takvim');
  if (/basvurum|durum|onaylan|ne asamada|reddedil|geri cevril/.test(t)) niyetler.push('durum');
  if (/defter|sicil|staj dosyas/.test(t)) niyetler.push('defter');

  return { tarihler, gunSayisi, cumartesi, niyetler };
}

/** Metindeki tüm tarihleri (sayısal ve "6 Temmuz 2027" biçimi) ISO olarak döndürür; denetim için. */
export function metindekiTarihler(metin: string): IsoDate[] {
  const t = foldTr(metin);
  const out = new Set<IsoDate>();
  for (const m of t.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) out.add(`${m[1]}-${m[2]}-${m[3]}`);
  for (const m of t.matchAll(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g)) out.add(`${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`);
  const ayRe = new RegExp(`(\\d{1,2})\\s+(${AYLAR.join('|')})[a-z']*\\s+(\\d{4})`, 'g');
  for (const m of t.matchAll(ayRe)) out.add(`${m[3]}-${pad(AYLAR.indexOf(m[2]!) + 1)}-${pad(Number(m[1]))}`);
  return [...out].filter(isValidIso);
}

/** "2027-07-05" -> "5 Temmuz 2027 Pazartesi" */
export function uzunTarih(d: IsoDate): string {
  const AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const GUN = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const [y, m, g] = d.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, g)).getUTCDay();
  return `${g} ${AY[m - 1]} ${y} ${GUN[wd]}`;
}
