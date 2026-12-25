import { describe, expect, it } from 'vitest';
import { analyzeLogbook, duplicateGroups, extractEntries, foldTr } from '../src/logbook.js';

const ctx = {
  fullName: 'Ayşe Yılmaz',
  studentNo: '202113709001',
  companyName: 'Örnek Yazılım A.Ş.',
  startDate: '2026-07-06',
  endDate: '2026-07-17',
  declaredDays: 9,
  saturdayIncluded: false,
};
const holidays = [{ date: '2026-07-15', name: 'Demokrasi ve Millî Birlik Günü' }];

const TOPICS = [
  'Şirketin yazılım geliştirme süreçleri ve güvenlik kuralları hakkında oryantasyon eğitimi aldım, geliştirme ortamını kurdum',
  'Git dal stratejisini öğrendim, ilk görevim olarak giriş sayfasındaki doğrulama hatasını düzelttim ve birleştirme isteği açtım',
  'PostgreSQL veritabanındaki sipariş tablolarının şemasını inceledim, yavaş çalışan iki sorguya indeks ekledim',
  'React ile müşteri listesi ekranının filtreleme bileşenini yazdım, tasarım ekibiyle renkleri gözden geçirdik',
  'Docker compose dosyasını düzenleyip test ortamını ayağa kaldırdım, kapsayıcı günlüklerini okumayı öğrendim',
  'REST servisine sayfalama ekledim, Swagger belgelerini güncelledim ve kıdemli mühendisle kod incelemesi yaptık',
  'Birim testlerinin kapsamını artırmak için Jest ile yirmi yeni test yazdım, iki hatayı ortaya çıkardım',
  'Sürekli entegrasyon hattındaki başarısız adımı araştırdım, önbellek ayarını değiştirerek derleme süresini kısalttım',
  'Haftalık sprint toplantısına katıldım, kendi görevlerimi sundum ve sonraki sprintin görevlerini aldım',
  'Raporlama modülünde Excel dışa aktarma özelliğini tamamladım, staj sorumlusuna genel bir sunum yaptım',
  'Kullanıcı geri bildirimlerini sınıflandıran küçük bir Python betiği yazdım ve sonuçları ekiple paylaştım',
  'Mobil uygulamanın API isteklerini Postman ile test ettim, hata kodlarını belgeledim',
];
const body = (n: number) => `${TOPICS[n % TOPICS.length]}.`;

function defter(dates: string[], extra = ''): string {
  return [
    'STAJ DEFTERİ — Ayşe Yılmaz (202113709001) — Örnek Yazılım',
    ...dates.flatMap((d, i) => [`Tarih: ${d}`, body(i + 1)]),
    extra,
  ].join('\n');
}

describe('extractEntries', () => {
  it('satır başındaki tarihleri başlık sayar, metin içindeki tarihleri saymaz', () => {
    const text = '06.07.2026\nİlk gün 20.08.2026 teslim tarihli projeyi inceledim.\n07/07/2026 Pazartesi\nİkinci gün.\n8 Temmuz 2026\nÜçüncü gün.';
    const e = extractEntries(text);
    expect(e.map((x) => x.date)).toEqual(['2026-07-06', '2026-07-07', '2026-07-08']);
    expect(e[0]!.text).toContain('20.08.2026');
  });

  it('gün adı ve "Gün 3 -" önekini kabul eder', () => {
    const e = extractEntries('Pazartesi, 06.07.2026\nA işi.\nGün 2 - 07.07.2026\nB işi.');
    expect(e.map((x) => x.date)).toEqual(['2026-07-06', '2026-07-07']);
  });
});

describe('analyzeLogbook', () => {
  it('eksiksiz defterde uyarı vermez', () => {
    const dates = ['06.07.2026', '07.07.2026', '08.07.2026', '09.07.2026', '10.07.2026', '13.07.2026', '14.07.2026', '16.07.2026', '17.07.2026'];
    const a = analyzeLogbook({ text: defter(dates), pageCount: 9, ctx, holidays });
    expect(a.expectedDates).toHaveLength(9);
    expect(a.validEntryDays).toBe(9);
    expect(a.warnings).toEqual([]);
  });

  it('eksik gün, tatil, aralık dışı ve kopya kayıtları bulur', () => {
    const dates = ['06.07.2026', '07.07.2026', '08.07.2026', '15.07.2026', '20.07.2026'];
    const same = 'Ekiple birlikte REST servisinin modülü üzerinde çalıştım, birim testleri yazdım ve kod incelemesine katıldım.';
    const text = [
      'Ayşe Yılmaz Örnek Yazılım',
      ...dates.map((d, i) => `${d}\n${i === 1 || i === 2 ? same : body(i + 10)}`),
    ].join('\n');
    const a = analyzeLogbook({ text, pageCount: 5, ctx, holidays });
    const codes = a.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['D03', 'D04', 'D05', 'D06', 'D07']));
    expect(a.missingDates).toContain('2026-07-09');
    expect(a.offDayDates).toEqual(['2026-07-15']);
    expect(a.outOfRangeDates).toEqual(['2026-07-20']);
    expect(a.duplicateGroups).toEqual([['2026-07-07', '2026-07-08']]);
    expect(a.warnings.find((w) => w.code === 'D05')!.message).toContain('Demokrasi');
  });

  it('metin yoksa tarih kontrolü yapmaz, bilgi notu düşer', () => {
    const a = analyzeLogbook({ text: '  ', pageCount: 3, ctx, holidays });
    expect(a.warnings.map((w) => w.code)).toEqual(['D01']);
  });

  it('öğrenci ve işyeri adı geçmiyorsa bilgi notu düşer', () => {
    const text = '06.07.2026\n' + body(1) + '\n07.07.2026\n' + body(2);
    const codes = analyzeLogbook({ text, pageCount: 1, ctx, holidays }).warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['D09', 'D10']));
  });
});

describe('yardımcılar', () => {
  it('foldTr Türkçe harfleri indirger', () => {
    expect(foldTr('İŞÇİ ığdır Ağustos')).toBe('isci igdir agustos');
  });
  it('kısa kayıtları kopya saymaz', () => {
    expect(duplicateGroups([
      { date: '2026-07-06', text: 'Toplantı.', words: 1 },
      { date: '2026-07-07', text: 'Toplantı.', words: 1 },
    ])).toEqual([]);
  });
});

import { closingState, compareEvaluationForm, logbookDeadline } from '../src/logbook.js';

describe('defter son teslim', () => {
  it('stajdan sonraki ilk 31 Ekim', () => {
    expect(logbookDeadline('2026-08-28')).toBe('2026-10-31');
    expect(logbookDeadline('2026-10-31')).toBe('2026-10-31');
    expect(logbookDeadline('2026-12-11')).toBe('2027-10-31');
    expect(logbookDeadline('2027-05-14', '06-30')).toBe('2027-06-30');
    expect(logbookDeadline('2027-01-10', '02-29')).toBe('2027-02-28');
  });
  it('süre geçince durum "teslim süresi geçti" olur', () => {
    expect(closingState('2026-08-28', '2026-10-31', null, false)).toBe('defter_bekleniyor');
    expect(closingState('2026-08-28', '2026-11-01', null, false)).toBe('defter_suresi_gecti');
    expect(closingState('2026-08-28', '2026-11-01', 'komisyon_bekliyor', false)).toBe('inceleniyor');
  });
  it('başlamamış staj "sürüyor" değil "başlamadı" görünür', () => {
    expect(closingState('2027-07-30', '2026-12-20', null, false, '10-31', '2027-07-05')).toBe('baslamadi');
    expect(closingState('2027-07-30', '2027-07-05', null, false, '10-31', '2027-07-05')).toBe('devam_ediyor');
  });
});

describe('sicil fişi karşılaştırması', () => {
  const ex = {
    studentName: 'AYŞE YILMAZ', studentNo: '202113709001', companyName: 'Örnek Yazılım', startDate: '2026-07-06', endDate: '2026-07-17',
    attendedDays: 9, absentDays: 0, overallResult: 'olumlu' as const, hasSignature: true, hasStamp: true,
  };
  it('uyumlu fişte uyarı yok', () => {
    expect(compareEvaluationForm(ex, ctx, new Set(['E_ISYERI_TARIH', 'E_OLUMSUZ_ONCELIK']))).toEqual([]);
  });
  it('numara, imza, devam ve olumsuz sonucu uyarır; ek kurallar kapalıysa işyeri/tarih bakılmaz', () => {
    const w = compareEvaluationForm(
      { ...ex, studentNo: '202113709999', hasStamp: false, attendedDays: 7, absentDays: 2, overallResult: 'olumsuz', companyName: 'Başka Firma', endDate: '2026-07-20' },
      ctx,
    );
    expect(w.map((x) => x.code)).toEqual(['E01', 'E03', 'E04', 'E05']);
    const all = compareEvaluationForm(
      { ...ex, absentDays: 2, overallResult: 'olumsuz', companyName: 'Başka Firma', endDate: '2026-07-20' },
      ctx,
      new Set(['E_ISYERI_TARIH', 'E_OLUMSUZ_ONCELIK']),
    );
    expect(all.map((x) => x.code)).toEqual(['E05', 'E06', 'E07', 'E08']);
    expect(all[0]!.title).toContain('ÖNCELİKLİ');
  });
  it('ad farklıysa uyarır, okunamadıysa bilgi ister', () => {
    expect(compareEvaluationForm({ ...ex, studentNo: null, studentName: 'Mehmet Kaya' }, ctx).map((x) => x.code)).toEqual(['E01']);
    expect(compareEvaluationForm({ ...ex, studentNo: null, studentName: null }, ctx).map((x) => x.code)).toEqual(['E02']);
  });
});

describe('kopya günlerde sayfa şablonu', () => {
  const isler = [
    'jenkins hattindaki basarisiz entegrasyon testini arastirdim veritabaninin hazirlanma sirasini degistirerek cozdum',
    'react panelinde filtre bileseni yazdim tasarim ekibinin cizimine gore renkleri ayarladim',
    'postgresql sorgusunu explain ile inceledim bilesik indeks ekleyerek sureyi dusurdum',
    'docker compose dosyasina redis onbellegi ekledim urun detay ucunda yaniti hizlandirdim',
    'swagger belgelerini guncelledim postman koleksiyonunu yeni uclarla genislettim ekiple paylastim',
    'guvenlik taramasinda cikan bagimlilik aciklarini guncelledim sonuclari raporlayip sundum',
  ];
  const antet = 'staj defteri donemin baslamasindan itibaren icinde bilgisayar muhendisligi bolum sekreterligine teslim edilecektir';
  // Kaşe metni her sayfada başka yerden bölünür
  const kayit = (gun: number, is: string) => ({ date: `2026-07-${gun}`, text: `${is} ${antet} kase${gun} ege${gun} vergi${gun}`, words: 30 });

  it('kaşe metni farklı bölünse de aynı iki gün yakalanır, farklı günler yakalanmaz', () => {
    const gunler = isler.map((is, i) => kayit(10 + i, is));
    expect(duplicateGroups(gunler)).toEqual([]);
    expect(duplicateGroups([...gunler, kayit(20, isler[0]!)])).toEqual([['2026-07-10', '2026-07-20']]);
  });
});
