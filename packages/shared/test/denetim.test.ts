import { describe, expect, it } from 'vitest';
import {
  checkPersonName,
  checkStudentNo,
  classifyPhone,
  countWorkdays,
  DEFAULT_HOLIDAYS,
  isBlank,
  isDenetimEmail,
  isExtension,
  parseDenetimDate,
  parseEH,
  parseNationalIdField,
  sonTeslimGunu,
  splitPhones,
} from '../src/index.js';

describe('EK-1 denetim kuralları: ortak tanımlar', () => {
  it('boş sayılan değer', () => {
    for (const v of ['', '  ', '-', '—', 'yok', 'Yok', null, undefined]) expect(isBlank(v)).toBe(true);
    expect(isBlank('0')).toBe(false);
  });

  it('E/H alanı', () => {
    expect(parseEH('E')).toBe('E');
    expect(parseEH('evet')).toBe('E');
    expect(parseEH('HAYIR')).toBe('H');
    expect(parseEH('h')).toBe('H');
    expect(parseEH('—')).toBeNull();
    expect(parseEH('X')).toBeNull();
  });

  it('tarih biçimi: gün, ay, yıl; ay yazıyla olabilir; takvimde var olmalı', () => {
    expect(parseDenetimDate('03.08.2026')).toBe('2026-08-03');
    expect(parseDenetimDate('03/08/2026')).toBe('2026-08-03');
    expect(parseDenetimDate('3-8-2026')).toBe('2026-08-03');
    expect(parseDenetimDate('3 Ağustos 2026')).toBe('2026-08-03');
    expect(parseDenetimDate('28 agustos 2026')).toBe('2026-08-28');
    expect(parseDenetimDate('31.06.2026')).toBeNull();
    expect(parseDenetimDate('2026-08-03')).toBeNull();
    expect(parseDenetimDate('03.08.26')).toBeNull();
  });

  it('e-posta biçimi', () => {
    expect(isDenetimEmail('a@gmail.com')).toBe(true);
    expect(isDenetimEmail('a@b@c.com')).toBe(false);
    expect(isDenetimEmail('@gmail.com')).toBe(false);
    expect(isDenetimEmail('a@gmail')).toBe(false);
    expect(isDenetimEmail('a b@gmail.com')).toBe(false);
  });

  it('telefon biçimi (belgedeki örnekler)', () => {
    expect(classifyPhone('0850 222 07 24')).toBe('850');
    expect(classifyPhone('+90 216 234 3410')).toBe('sabit');
    expect(classifyPhone('444 1 234')).toBe('444');
    expect(classifyPhone('(0532) 123-45-67')).toBe('cep');
    expect(classifyPhone('905321234567')).toBe('cep');
    expect(classifyPhone('612 1400')).toBeNull();
    expect(classifyPhone('10116')).toBeNull();
    expect(splitPhones('0266 612 14 00 / 0532 123 45 67')).toHaveLength(2);
    expect(isExtension('10116')).toBe(true);
    expect(isExtension('Dahili: 245')).toBe(true);
  });
});

describe('EK-1 denetim kuralları: maddeler', () => {
  it('madde 1: öğrenci numarası', () => {
    expect(checkStudentNo('202313709045', 2026).ok).toBe(true);
    expect(checkStudentNo('201213709045', 2026).ok).toBe(false);
    expect(checkStudentNo('20231370904', 2026).ok).toBe(false);
    expect(checkStudentNo('202713709045', 2026).ok).toBe(false);
    expect(checkStudentNo('202323709045', 2026).ok).toBe(false);
  });

  it('madde 2 ve 15: ad soyad', () => {
    expect(checkPersonName('Ayşe Yılmaz').ok).toBe(true);
    expect(checkPersonName('Çağrı Gül Öztürk').ok).toBe(true);
    expect(checkPersonName('Ayşe').ok).toBe(false);
    expect(checkPersonName('Ayşe Y').ok).toBe(false);
    expect(checkPersonName('Ayşe Yılmaz2').ok).toBe(false);
    expect(checkPersonName('H. Alper Yılmaz').ok).toBe(false);
    expect(checkPersonName('H. Alper Yılmaz', { yetkili: true }).ok).toBe(true);
    expect(checkPersonName('Doç. Dr. Hüseyin GÜNEŞ', { yetkili: true }).ok).toBe(true);
    expect(checkPersonName('Öğr.Gör. Ali Kaya', { yetkili: true }).ok).toBe(true);
  });

  it('madde 3: kimlik numarasının yanındaki ekler atılır', () => {
    expect(parseNationalIdField('10000000146 / T.C.')).toBe('10000000146');
    expect(parseNationalIdField('100 000 001 46 Türk')).toBe('10000000146');
  });

  it('madde 21: en geç staj başlangıcından 20 gün önce', () => {
    expect(sonTeslimGunu('2026-08-03')).toBe('2026-07-14');
  });

  it('madde 26: belgedeki örnekler', () => {
    const opts = { saturday: false, holidays: DEFAULT_HOLIDAYS };
    expect(countWorkdays('2026-08-03', '2026-08-28', opts).count).toBe(20);
    expect(countWorkdays('2026-07-20', '2026-08-21', opts).count).toBe(25);
    // 2024: Kurban Bayramı 16–19 Haziran iş günü sayılmaz
    expect(countWorkdays('2024-06-17', '2024-07-12', opts).count).toBe(17);
  });
});
