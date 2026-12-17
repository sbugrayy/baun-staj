import { describe, expect, it } from 'vitest';
import { metindekiTarihler, soruyuCozumle, uzunTarih } from '../src/soru-tarihleri.js';

const TODAY = '2026-12-17';

describe('soruyuCozumle', () => {
  it('ay adıyla yazılan tarih ve gün sayısını bulur, yılı ileriye tahmin eder', () => {
    const r = soruyuCozumle('6 Temmuzda başlarsam 20 iş günü ne zaman biter?', TODAY);
    expect(r.tarihler).toEqual(['2027-07-06']);
    expect(r.gunSayisi).toBe(20);
    expect(r.niyetler).toContain('bitis');
    expect(r.cumartesi).toBeNull();
  });

  it('sayısal tarihleri ve Cumartesi dahil bilgisini okur', () => {
    const r = soruyuCozumle('05.07.2027 - 30.07.2027 arası Cumartesi dahil kaç iş günü?', TODAY);
    expect(r.tarihler).toEqual(['2027-07-05', '2027-07-30']);
    expect(r.cumartesi).toBe(true);
    expect(r.niyetler).toContain('sure');
    expect(r.gunSayisi).toBeNull();
  });

  it('Cumartesi hariç denirse false', () => {
    expect(soruyuCozumle('cumartesi hariç 2027-07-05 başlangıç', TODAY).cumartesi).toBe(false);
  });

  it('yılsız sayısal tarih ve başvuru niyeti', () => {
    const r = soruyuCozumle('Yaz stajı başvurusu ne zamana kadar? 1.6 da açılıyor mu', TODAY);
    expect(r.tarihler).toEqual(['2027-06-01']);
    expect(r.niyetler).toEqual(expect.arrayContaining(['basvuru', 'takvim']));
  });

  it('tarih yoksa boş döner; tatil niyeti', () => {
    const r = soruyuCozumle('Resmi tatiller sayılıyor mu? Arife yarım gün mü?', TODAY);
    expect(r.tarihler).toEqual([]);
    expect(r.niyetler).toContain('tatil');
  });
});

describe('metindekiTarihler', () => {
  it('farklı biçimleri toplar', () => {
    expect(metindekiTarihler('Bitiş 30.07.2027, başlangıç 5 Temmuz 2027 ve 2027-08-02').sort()).toEqual([
      '2027-07-05',
      '2027-07-30',
      '2027-08-02',
    ]);
  });
});

it('uzunTarih', () => {
  expect(uzunTarih('2027-07-05')).toBe('5 Temmuz 2027 Pazartesi');
});
