import {
  addDays,
  computeEndDate,
  countWorkdays,
  donemIciBasvuruSonGunu,
  egitimYili,
  type Holiday,
  type IsoDate,
  isValidStartDay,
  rangesOverlap,
  STAJ_GUN_SAYISI,
  STATUS_LABELS,
  type ApplicationStatus,
  soruyuCozumle,
  trDate,
  uzunTarih,
  weekday,
} from '@baun-staj/shared';
import type { Sql } from '../db.js';

/**
 * Asistanın kullandığı hesaplar. Sonuçlar hem LLM'e bağlam olarak verilir hem de arayüzde
 * ayrı bir kart olarak gösterilir; böylece LLM yanlış anlatsa bile doğru rakam ekranda kalır.
 */
export interface Hesap {
  tur: 'bitis' | 'sure' | 'pencere' | 'tatil' | 'basvurularim' | 'bugun';
  baslik: string;
  satirlar: string[];
  uyarilar: string[];
}

export interface HesapSonucu {
  hesaplar: Hesap[];
  /** Hesaplarda geçen tüm tarihler; cevabın uydurma tarih içerip içermediği buna göre denetlenir. */
  tarihler: IsoDate[];
}

interface CalEvent {
  academicYear: string;
  kind: string;
  title: string;
  start: IsoDate;
  end: IsoDate;
}

const SINAV_TURLERI = new Set(['ara_sinav', 'final', 'butunleme', 'tek_ders']);

export async function hesapla(
  sql: Sql,
  soru: string,
  today: IsoDate,
  user: { id: string; role: string },
): Promise<HesapSonucu> {
  const c = soruyuCozumle(soru, today);
  const holidays = [...(await sql<Holiday[]>`SELECT date, name FROM holidays ORDER BY date`)];
  const yil = egitimYili(today);
  const sonrakiYil = `${Number(yil.slice(0, 4)) + 1}-${Number(yil.slice(0, 4)) + 2}`;
  const events = [
    ...(await sql<CalEvent[]>`
      SELECT academic_year AS "academicYear", kind, title, start_date AS start, end_date AS "end"
      FROM academic_calendar_events WHERE approved AND academic_year IN (${yil}, ${sonrakiYil})
      ORDER BY start_date, kind`),
  ];
  const tarihler = new Set<IsoDate>([today]);
  const hesaplar: Hesap[] = [];
  const not = (d: IsoDate) => {
    tarihler.add(d);
    return `${trDate(d)} (${uzunTarih(d).split(' ').at(-1)})`;
  };
  const cumartesi = c.cumartesi ?? false;
  const cumartesiNotu = c.cumartesi === null ? 'Cumartesi çalışılmadığı varsayıldı (işyeri Cumartesi çalışıyorsa söyleyin).' : null;
  const opts = { saturday: cumartesi, holidays };

  hesaplar.push({ tur: 'bugun', baslik: 'Bugün', satirlar: [`Bugün ${uzunTarih(today)}. İçinde bulunulan eğitim-öğretim yılı ${yil}.`], uyarilar: [] });

  const yazDonemi = events.find((e) => e.kind === 'staj_yaz_donemi');
  const yazBasvuru = events.find((e) => e.kind === 'staj_basvuru_yaz');

  // 1) Başlangıç tarihi verildiyse bitiş tarihi
  if (c.tarihler.length === 1) {
    const start = c.tarihler[0]!;
    const gun = c.gunSayisi ?? STAJ_GUN_SAYISI;
    const uyarilar: string[] = [];
    if (gun > STAJ_GUN_SAYISI) uyarilar.push(`Bir staj en fazla ${STAJ_GUN_SAYISI} iş günüdür; ${gun} gün tek başvuruda olmaz.`);
    if (gun < 10) uyarilar.push('Bir staj en az 10 iş günü olmalıdır.');
    const end = computeEndDate(start, Math.min(gun, 120), opts);
    const r = countWorkdays(start, end, opts);
    const satirlar = [
      `Başlangıç: ${not(start)}`,
      `${gun} iş günü ${cumartesi ? '(Cumartesi dahil) ' : ''}şu gün dolar: ${not(end)}`,
    ];
    if (r.skippedHolidays.length)
      satirlar.push(`Aradaki resmi tatiller sayılmadı: ${r.skippedHolidays.map((h) => `${not(h.date)} ${h.name}`).join('; ')}`);
    else satirlar.push('Aradaki günlerde iş gününe denk gelen resmi tatil yok.');
    if (cumartesiNotu) satirlar.push(cumartesiNotu);
    if (!isValidStartDay(start, holidays))
      uyarilar.push(
        `${trDate(start)} ${uzunTarih(start).split(' ').at(-1)}. Staj olağanüstü bir durum yoksa Pazartesi başlamalıdır (Pazartesi resmi tatilse o haftanın ilk iş günü).`,
      );
    if (weekday(start) === 0 || holidays.some((h) => h.date === start)) uyarilar.push('Başlangıç günü iş günü değil.');
    if (yazDonemi && start >= addDays(yazDonemi.start, -60) && start <= yazDonemi.end) {
      if (start < yazDonemi.start) uyarilar.push(`Yaz stajı en erken ${not(yazDonemi.start)} başlayabilir (onaylı akademik takvim).`);
      if (end > yazDonemi.end) uyarilar.push(`Yaz stajı en geç ${not(yazDonemi.end)} bitmelidir; bu plan o tarihi aşıyor.`);
    }
    const sinavlar = events.filter((e) => SINAV_TURLERI.has(e.kind) && rangesOverlap(start, end, e.start, e.end));
    for (const s of sinavlar) uyarilar.push(`Staj ${s.title} (${not(s.start)} – ${not(s.end)}) ile çakışıyor; sınav dönemlerinde staj yapılamaz.`);
    const yazOkulu = events.find((e) => e.kind === 'yaz_okulu' && rangesOverlap(start, end, e.start, e.end));
    if (yazOkulu) uyarilar.push(`Tarihler yaz öğretimiyle (${not(yazOkulu.start)} – ${not(yazOkulu.end)}) çakışıyor; yaz okuluna kayıtlıysanız bu sürede staj yapamazsınız.`);
    const yazStaji = yazDonemi && start >= addDays(yazDonemi.start, -60) && start <= yazDonemi.end;
    if (yazStaji) {
      if (yazBasvuru) satirlar.push(`Yaz stajı başvuruları: ${not(yazBasvuru.start)} – ${not(yazBasvuru.end)}.`);
    } else {
      const son = donemIciBasvuruSonGunu(start);
      satirlar.push(
        `${yazDonemi ? 'Bu tarih yaz stajı dönemi dışında, yani dönem içi staj olur' : 'Dönem içi staj olursa'}: başvuru son günü ${not(son)} (stajdan önceki ayın 10'u).`,
      );
      if (son < today) uyarilar.push('Bu başlangıç için dönem içi başvuru süresi geçmiş.');
    }
    // Evrakın 15 gün önce tamamlanması (bölüm), yönergenin 10 gün alt sınırı
    satirlar.push(`Evrak en geç ${not(addDays(start, -15))} tarihine kadar tamamlanmalı (başlangıçtan 15 gün önce).`);
    hesaplar.push({ tur: 'bitis', baslik: `${gun} iş günü stajın bitişi`, satirlar, uyarilar });
  }

  // 2) İki tarih: aradaki iş günü
  if (c.tarihler.length >= 2) {
    const [a, b] = [c.tarihler[0]!, c.tarihler[1]!].sort() as [IsoDate, IsoDate];
    const r = countWorkdays(a, b, opts);
    const satirlar = [
      `${not(a)} – ${not(b)} arası (iki gün dahil) ${cumartesi ? 'Cumartesi dahil ' : ''}${r.count} iş günü.`,
      r.skippedHolidays.length
        ? `Sayılmayan resmi tatiller: ${r.skippedHolidays.map((h) => `${not(h.date)} ${h.name}`).join('; ')}`
        : 'Aralıkta iş gününe denk gelen resmi tatil yok.',
    ];
    if (cumartesiNotu) satirlar.push(cumartesiNotu);
    const uyarilar: string[] = [];
    if (r.count > STAJ_GUN_SAYISI) uyarilar.push(`Bu aralık ${STAJ_GUN_SAYISI} iş gününden uzun; bir staj en fazla ${STAJ_GUN_SAYISI} iş günüdür.`);
    if (r.count < STAJ_GUN_SAYISI && r.count >= 1)
      satirlar.push(`${STAJ_GUN_SAYISI} iş gününe tamamlamak için bitiş ${not(computeEndDate(a, STAJ_GUN_SAYISI, opts))} olmalı.`);
    hesaplar.push({ tur: 'sure', baslik: 'İş günü sayısı', satirlar, uyarilar });
  }

  // 3) Başvuru / takvim soruları: onaylı pencereler
  // Başlangıç tarihi verilmiş bir bitiş sorusunda tüm takvim kartı gürültü olur; yalnız başvuru/takvim sorusunda göster
  if (c.niyetler.includes('basvuru') || (c.tarihler.length === 0 && (c.niyetler.includes('takvim') || c.niyetler.includes('bitis')))) {
    const staj = events.filter((e) => e.kind.startsWith('staj_'));
    const satirlar: string[] = [];
    const uyarilar: string[] = [];
    if (!staj.length) {
      uyarilar.push(`${yil} için staj başvuru tarihleri henüz staj komisyonunca onaylanmadı. Onaylanınca burada ve Evrak sayfasında görünür.`);
    }
    for (const e of staj) satirlar.push(`${e.academicYear} · ${e.title}: ${not(e.start)} – ${not(e.end)}`);
    if (yazBasvuru) {
      if (today < yazBasvuru.start) satirlar.push(`Yaz stajı başvuruları henüz açılmadı; ${not(yazBasvuru.start)} tarihinde açılır.`);
      else if (today <= yazBasvuru.end) satirlar.push(`Yaz stajı başvuruları şu an açık; son gün ${not(yazBasvuru.end)}.`);
      else satirlar.push('Bu yılın yaz stajı başvuru süresi sona erdi.');
    }
    satirlar.push("Dönem içi staj: başvuru, stajın başlayacağı aydan önceki ayın 10'una kadar (10'u dahil).");
    const sinav = events.filter((e) => SINAV_TURLERI.has(e.kind) && e.end >= today).slice(0, 6);
    if (sinav.length) satirlar.push(`Staj yapılamayacak yaklaşan sınav dönemleri: ${sinav.map((s) => `${s.title} ${not(s.start)} – ${not(s.end)}`).join('; ')}`);
    hesaplar.push({ tur: 'pencere', baslik: 'Onaylı staj takvimi', satirlar, uyarilar });
  }

  // 4) Tatil soruları
  if (c.niyetler.includes('tatil')) {
    const from = c.tarihler[0] ? addDays(c.tarihler[0], -7) : today;
    const to = c.tarihler[1] ?? (c.tarihler[0] ? addDays(c.tarihler[0], 60) : addDays(today, 365));
    // Tarih verilmediyse yalnız yaklaşan birkaç tatil; uzun liste cevabı boğar
    const list = holidays.filter((h) => h.date >= from && h.date <= to).slice(0, c.tarihler.length ? 20 : 6);
    hesaplar.push({
      tur: 'tatil',
      baslik: 'Resmi tatiller',
      satirlar: [
        'Resmi tatil günleri staj süresine hiç sayılmaz. Arife için yarım gün kuralı uygulanmaz; arife tam iş günüdür.',
        ...(list.length ? list.map((h) => `${not(h.date)} ${h.name}`) : ['Bu aralıkta resmi tatil yok.']),
      ],
      uyarilar: [],
    });
  }

  // 5) Öğrencinin kendi başvuruları
  if (user.role === 'ogrenci' && (c.niyetler.includes('durum') || /basvurum|stajim/.test(soru.toLowerCase()))) {
    const apps = await sql<{ status: ApplicationStatus; type: string; start: IsoDate; end: IsoDate; no: string | null }[]>`
      SELECT status, internship_type AS type, start_date AS start, end_date AS "end", form->>'internshipNo' AS no
      FROM applications WHERE student_id = ${user.id} ORDER BY created_at DESC LIMIT 5`;
    hesaplar.push({
      tur: 'basvurularim',
      baslik: 'Başvurularınız',
      satirlar: apps.length
        ? apps.map((a) => `Staj-${a.no ?? '?'} (${a.type === 'yaz' ? 'yaz' : 'dönem içi'}), ${not(a.start)} – ${not(a.end)}: ${STATUS_LABELS[a.status]}`)
        : ['Sistemde başvurunuz yok.'],
      uyarilar: [],
    });
  }

  return { hesaplar, tarihler: [...tarihler] };
}
