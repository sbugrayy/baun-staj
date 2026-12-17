import { describe, expect, it } from 'vitest';
import {
  BOLUM_YAZ_BASVURU_GOZLEMLERI,
  DEFAULT_HOLIDAYS,
  donemIciBasvuruSonGunu,
  kuralOgren,
  kuraliAcikla,
  pencereleriTuret,
  TAKVIM_2025_2026,
  TAKVIM_2026_2027,
  turetilmisOlaylar,
  uygula,
  validateTakvim,
  type Gozlem,
} from '../src/index.js';

const gozlem2026: Gozlem = { takvim: TAKVIM_2025_2026, ...BOLUM_YAZ_BASVURU_GOZLEMLERI[0] };

describe('akademik takvim verisi', () => {
  it('iki yılın verisi tutarlı', () => {
    expect(validateTakvim(TAKVIM_2025_2026)).toEqual([]);
    expect(validateTakvim(TAKVIM_2026_2027)).toEqual([]);
  });

  it('hatalı çıkarımı yakalar', () => {
    const bozuk = { ...TAKVIM_2026_2027, baharButunleme: { start: '2027-06-01', end: '2027-05-30' } };
    expect(validateTakvim(bozuk).length).toBeGreaterThan(0);
  });
});

describe('kural öğrenme (önceki yıl → bu yıl)', () => {
  const ogr = kuralOgren([gozlem2026]);

  it('2025-2026 takvimi ile bölüm duyurusunu eşleştirip kuralı bulur', () => {
    expect(ogr.acilis.secilen).toEqual({ dayanak: { alan: 'baharFinal', uc: 'start' }, donusum: 'ayin_1i' });
    expect(ogr.kapanis.secilen).toEqual({ dayanak: { alan: 'baharButunleme', uc: 'end' }, donusum: 'ertesi_gun' });
    expect(kuraliAcikla(ogr.acilis.secilen!)).toBe('bahar yarıyıl sonu sınavları başladığı ayın 1’i');
  });

  it('bulunan kural önceki yılın duyurusunu birebir üretir', () => {
    expect(uygula(ogr.acilis.secilen!, TAKVIM_2025_2026)).toBe('2026-06-01');
    expect(uygula(ogr.kapanis.secilen!, TAKVIM_2025_2026)).toBe('2026-07-15');
  });

  it('kuralı 2026-2027 takvimine uygular: 1 Haziran–3 Temmuz 2027, staj en erken 5 Temmuz 2027', () => {
    const p = pencereleriTuret(TAKVIM_2026_2027, { holidays: DEFAULT_HOLIDAYS, ogrenilen: ogr });
    expect(p.yaz.basvuru).toEqual({ start: '2027-06-01', end: '2027-07-03' });
    expect(p.yaz.enErkenBaslangic).toBe('2027-07-05');
    // 2027-2028 takvimi yok: güz 13 Eylül 2027 tahmin edilir, son iş günü 10 Eylül Cuma
    expect(p.yaz.enGecBitisTahmini).toBe(true);
    expect(p.yaz.enGecBitis).toBe('2027-09-10');
    // 3 Temmuz 2027 Cumartesi: komisyon uyarılır
    expect(p.uyarilar.some((u) => u.includes('03.07.2027') && u.includes('iş günü değil'))).toBe(true);
  });

  it('sonraki yılın güz başlangıcı biliniyorsa onu kullanır', () => {
    const p = pencereleriTuret(TAKVIM_2025_2026, {
      holidays: DEFAULT_HOLIDAYS,
      ogrenilen: ogr,
      sonrakiGuzBaslangici: TAKVIM_2026_2027.guz.start,
    });
    expect(p.yaz.basvuru).toEqual({ start: '2026-06-01', end: '2026-07-15' });
    expect(p.yaz.enErkenBaslangic).toBe('2026-07-20');
    expect(p.yaz.enGecBitis).toBe('2026-09-11');
    expect(p.yaz.enGecBitisTahmini).toBe(false);
  });

  it('eşit uyan alternatif yorum bu yıl farklı sonuç verirse uyarır', () => {
    // Bahar bütünlemesi bu yıl ayın başına kayarsa "final ayının 1'i" ile "bahar sonu ayının 1'i" ayrışır.
    const farkli = { ...TAKVIM_2026_2027, bahar: { start: '2027-02-08', end: '2027-05-28' } };
    const p = pencereleriTuret(farkli, { holidays: DEFAULT_HOLIDAYS, ogrenilen: ogr });
    expect(p.yaz.basvuru.start).toBe('2027-06-01');
    expect(p.uyarilar.some((u) => u.includes('farklı açılış') && u.includes('01.05.2027'))).toBe(true);
  });

  it('gözlem yoksa varsayılan kuralı kullanır ve uyarır', () => {
    const p = pencereleriTuret(TAKVIM_2026_2027, { holidays: DEFAULT_HOLIDAYS, ogrenilen: kuralOgren([]) });
    expect(p.yaz.basvuru).toEqual({ start: '2027-06-01', end: '2027-07-03' });
    expect(p.uyarilar.some((u) => u.includes('varsayılan kural'))).toBe(true);
  });

  it('hiçbir kural tutmazsa varsayılana düşer ve uyarır', () => {
    const tuhaf = kuralOgren([{ ...gozlem2026, acilis: '2026-03-17' }]);
    expect(tuhaf.acilis.secilen).toBeNull();
    const p = pencereleriTuret(TAKVIM_2026_2027, { holidays: DEFAULT_HOLIDAYS, ogrenilen: tuhaf });
    expect(p.uyarilar.some((u) => u.includes('açıklayan bir kural bulunamadı'))).toBe(true);
  });

  it('dönem içi stajda sınav haftaları yasak aralık olarak çıkar', () => {
    const p = pencereleriTuret(TAKVIM_2026_2027, { holidays: DEFAULT_HOLIDAYS, ogrenilen: ogr });
    const guz = p.donemIci.find((d) => d.donem === 'guz')!;
    expect(guz.yasak.map((y) => [y.start, y.end])).toEqual([
      ['2026-10-31', '2026-11-08'],
      ['2027-01-04', '2027-01-15'],
      ['2027-01-25', '2027-01-29'],
    ]);
    const olaylar = turetilmisOlaylar(p);
    expect(olaylar.map((o) => o.kind)).toEqual(['staj_basvuru_yaz', 'staj_yaz_donemi', 'staj_basvuru_donem_ici', 'staj_basvuru_donem_ici']);
  });
});

describe('dönem içi başvuru son günü', () => {
  it('stajın başladığı aydan önceki ayın 10’u', () => {
    expect(donemIciBasvuruSonGunu('2027-03-01')).toBe('2027-02-10');
    expect(donemIciBasvuruSonGunu('2027-01-31')).toBe('2026-12-10');
    expect(donemIciBasvuruSonGunu('2027-03-31')).toBe('2027-02-10');
  });
});
