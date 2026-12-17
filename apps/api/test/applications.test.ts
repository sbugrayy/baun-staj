import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import type { DocumentReviewInput, LlmProvider } from '../src/llm/types.js';
import { DIGITAL_PDF, ek3Xlsx, login, multipartBody, pdfWithImages, setup, TINY_PDF, validForm } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const OTHER_STUDENT = 'mehmet.kaya@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';

async function createWithDocs(app: FastifyInstance, cookie: string, form = validForm) {
  const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form, kvkkConsent: true } });
  expect(res.statusCode).toBe(201);
  const id = res.json().id as string;
  const up = async (kind: string, name: string, buf: Buffer, mime: string) => {
    const m = multipartBody(name, buf, mime);
    const r = await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
    expect(r.statusCode, r.body).toBe(201);
  };
  await up('ek1', 'ek1.pdf', TINY_PDF, 'application/pdf');
  await up('ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return id;
}

describe('başvuru akışı (mock LLM)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  beforeAll(async () => ({ app, sql } = await setup()));
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('giriş yapmadan başvuru listesine erişilemez', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/applications' });
    expect(res.statusCode).toBe(401);
  });

  it('KVKK rızası olmadan başvuru oluşturulamaz', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: validForm, kvkkConsent: false } });
    expect(res.statusCode).toBe(400);
  });

  it('kurallara uyan başvuru komisyona gider; komisyon onaylar', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    expect(sub.statusCode, sub.body).toBe(200);
    const body = sub.json();
    const errors = body.report.findings.filter((f: { status: string; severity: string }) => f.status === 'hata' && f.severity === 'engelleyici');
    expect(errors).toEqual([]);
    expect(body.status).toBe('komisyon_bekliyor');

    const kcookie = await login(app, COMMISSION);
    const list = await app.inject({ method: 'GET', url: '/api/applications?status=komisyon_bekliyor', headers: { cookie: kcookie } });
    expect(list.json().map((a: { id: string }) => a.id)).toContain(id);
    const notes = await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: kcookie } });
    expect(notes.json()[0].title).toBe('Yeni staj başvurusu');

    const dec = await app.inject({ method: 'POST', url: `/api/applications/${id}/decision`, headers: { cookie: kcookie }, payload: { decision: 'onayla' } });
    expect(dec.json().status).toBe('komisyon_onayladi');
  });

  it('hatalı başvuru gerekçesiyle geri çevrilir, öğrenci ısrar edebilir', async () => {
    const cookie = await login(app, STUDENT);
    // Çarşamba başlangıç, bütünleme bitişinden (14.07) önce ve 15 Temmuz'u kapsıyor: 18 iş günü
    const id = await createWithDocs(app, cookie, { ...validForm, internshipNo: 'II', startDate: '2026-07-08', endDate: '2026-08-03' });
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const body = sub.json();
    expect(body.status).toBe('ai_geri_cevirdi');
    const ids = body.report.findings.filter((f: { status: string }) => f.status === 'hata').map((f: { itemId: string }) => f.itemId);
    expect(ids).toContain('M26');
    expect(ids).toContain('E04');
    const m26 = body.report.findings.find((f: { itemId: string }) => f.itemId === 'M26');
    expect(m26).toMatchObject({ no: 26, group: 'denetim', method: 'kural', severity: 'engelleyici' });
    expect(m26.message).toContain('15.07.2026 Demokrasi');
    expect(m26.message).toContain('en erken 15.07.2026');
    expect(m26.message).toContain('tam 20');
    // Pazartesi kuralı hocanın listesinde yok; bölüm ek kontrolü olarak yalnız uyarı
    expect(body.report.findings.find((f: { itemId: string }) => f.itemId === 'E04').severity).toBe('uyari');

    const short = await app.inject({ method: 'POST', url: `/api/applications/${id}/insist`, headers: { cookie }, payload: { reason: 'kısa' } });
    expect(short.statusCode).toBe(400);
    const ins = await app.inject({
      method: 'POST',
      url: `/api/applications/${id}/insist`,
      headers: { cookie },
      payload: { reason: 'Firma Çarşamba başlatıyor, yazılı onayı komisyona ayrıca sunacağım.' },
    });
    expect(ins.json().status).toBe('komisyon_bekliyor');
  });

  it('eksik evrak E01 ile geri çevrilir', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: { ...validForm, isPaid: true }, kvkkConsent: true } });
    const id = res.json().id;
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const g01 = sub.json().report.findings.find((f: { itemId: string }) => f.itemId === 'E01');
    expect(g01.status).toBe('hata');
    expect(g01.message).toContain('EK-2');
  });

  it('başka öğrencinin başvurusu görülemez', async () => {
    const cookie = await login(app, STUDENT);
    const id = await createWithDocs(app, cookie);
    const other = await login(app, OTHER_STUDENT);
    const res = await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie: other } });
    expect(res.statusCode).toBe(404);
  });

  it('desteklenmeyen dosya türü reddedilir', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: validForm, kvkkConsent: true } });
    const m = multipartBody('x.exe', Buffer.from('MZ....'), 'application/pdf');
    const r = await app.inject({ method: 'POST', url: `/api/applications/${res.json().id}/documents/ek1`, headers: { cookie, ...m.headers }, payload: m.payload });
    expect(r.statusCode).toBe(415);
  });

  it('iş günü önizlemesi 15 Temmuz’u atlar', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/meta/workdays?start=2026-07-06&days=20' });
    expect(res.json()).toMatchObject({ end: '2026-08-03', count: 20 });
  });
});

describe('LLM bulguları ve denetim kuralları', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const seen: DocumentReviewInput[] = [];
  /** EK-1'den okunmuş gibi döndürülen alanlar; testler değiştirir. */
  let extracted: Record<string, unknown> = {};
  let modelVerdicts: Record<string, { status: 'gecti' | 'hata' | 'kontrol_edilemedi'; message?: string }> = {};
  const goodFields = {
    belge_sag_ust: 'EK-1',
    belge_baslik: 'ZORUNLU STAJ KABUL FORMU (Yaz stajı)',
    ogrenci_no: '202113709001',
    ad_soyad: 'Ayşe Yılmaz',
    tc_kimlik_no: '10000000146 / T.C.',
    ogrenci_eposta: 'ayse.yilmaz@ogr.balikesir.edu.tr',
    ogrenci_telefon: '0532 123 45 67',
    firma_adi: 'Örnek Yazılım A.Ş.',
    faaliyet_alani: 'Yazılım geliştirme',
    firma_telefon: '0266 123 45 67',
    firma_eposta: 'info@ornekyazilim.com.tr',
    calisan_sayisi: '45',
    muhendis_sayisi: '6 (Bilgisayar Mühendisi)',
    yurt_disi: 'H',
    baslama_tarihi: '03.08.2026',
    bitis_tarihi: '28 Ağustos 2026',
    cumartesi: 'Hayır',
    ucret: 'H',
    gun_sayisi: 'Staj I - 20 gün',
    yetkili_ad_soyad: 'Doç. Dr. H. Mert Kaya',
    yetkili_unvan: 'Yazılım Müdürü',
    yetkili_eposta: '',
    yetkili_telefon: '245',
    onay_tarihi: '20/05/2026',
    firma_kasesi_var: false,
    yetkili_kasesi_var: true,
    yetkili_kasesi_eposta: 'mert.kaya@ornekyazilim.com.tr',
    komisyon_onay_alani: '',
  };
  const fake: LlmProvider = {
    name: 'fake',
    visionModel: 'fake-vl',
    textModel: 'fake-t',
    async reviewDocument(input) {
      seen.push(input);
      return {
        extracted: input.fields ? extracted : undefined,
        findings: input.items.map((i) => ({ itemId: i.id, ...(modelVerdicts[i.id] ?? { status: 'gecti' as const }) })),
      };
    },
    async summarizeLogbook() {
      return { summary: '', topics: [], technologies: [], concerns: [] };
    },
    async transcribePages() {
      return '';
    },
    async reviewEvaluationForm() {
      throw new Error('kullanılmaz');
    },
    async chat() {
      return '';
    },
  };
  beforeAll(async () => ({ app, sql } = await setup({ llm: fake })));
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  async function submit(form = validForm, ek1 = TINY_PDF) {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form, kvkkConsent: true } });
    const id = res.json().id as string;
    for (const [kind, name, buf, mime] of [
      ['ek1', 'ek1.pdf', ek1, 'application/pdf'],
      ['ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ] as const) {
      const m = multipartBody(name, buf, mime);
      await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
    }
    const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    const body = sub.json();
    const f = (itemId: string) => body.report.findings.find((x: { itemId: string }) => x.itemId === itemId);
    return { body, f };
  }

  it('kurallara uyan EK-1 alanlarıyla geçer; kaşe istisnası ve dahili numara kabul edilir', async () => {
    extracted = { ...goodFields };
    modelVerdicts = {};
    const { body, f } = await submit();
    const errors = body.report.findings.filter((x: { status: string; severity: string }) => x.status === 'hata' && x.severity === 'engelleyici');
    expect(errors).toEqual([]);
    expect(body.status).toBe('komisyon_bekliyor');
    expect(f('M17')).toMatchObject({ status: 'gecti', source: 'kural' });
    expect(f('M17').message).toContain('kaşe istisnası');
    expect(f('M18').message).toContain('Dahili');
    expect(f('M26').message).toContain('20 iş günü');
    expect(body.report.extracted.ogrenci_no).toBe('202113709001');
    expect(body.report.pdf.ek1).toMatchObject({ scannedPages: 1, overlayImages: [] });

    const ek1 = seen.find((x) => x.kind === 'ek1')!;
    expect(ek1.images.length).toBe(1);
    const ids = ek1.items.map((i) => i.id);
    // Modelle ve model+PDF ile karar verilen maddeler modele gider; kuralla karar verilenler gitmez
    expect(ids).toEqual(expect.arrayContaining(['M00', 'M09', 'M10', 'M19', 'M20', 'M22', 'M25', 'E08']));
    expect(ids).not.toContain('M26');
    expect(ids).not.toContain('M01');
    expect(Object.keys(ek1.fields!)).toContain('onay_tarihi');
    expect(ek1.definitions!.islak).toContain('mürekkep');
    expect(ek1.evidence!.join(' ')).toContain('PDF taranmış');
  });

  it('modelin okuduğu hatalı alanlar kodla geri çevrilir', async () => {
    extracted = {
      ...goodFields,
      ogrenci_no: '201213709045',
      ad_soyad: 'Ayşe B Yılmaz',
      tc_kimlik_no: '99000000000',
      firma_telefon: '612 1400',
      firma_eposta: '',
      yurt_disi: '—',
      bitis_tarihi: '21.08.2026',
      baslama_tarihi: '20.07.2026',
      onay_tarihi: '30.06.2026',
      yetkili_ad_soyad: 'Mert Yılmaz',
      komisyon_onay_alani: 'Uygundur',
    };
    modelVerdicts = { M19: { status: 'hata', message: 'Kaşe resim olarak eklenmiş; çevresinde beyaz dikdörtgen zemin var.' } };
    const { body, f } = await submit();
    expect(body.status).toBe('ai_geri_cevirdi');
    expect(f('M01').message).toContain('2015');
    expect(f('M02').message).toContain('tek harf');
    expect(f('M03').status).toBe('hata');
    expect(f('M07').message).toContain('kısa ve dahili');
    expect(f('M08').message).toContain('kaşe yok');
    expect(f('M11').status).toBe('hata');
    expect(f('M19')).toMatchObject({ status: 'hata', source: 'llm' });
    // Onay tarihi, yükleme gününden (01.06.2026) sonra
    expect(f('M21').message).toContain('sonra olamaz');
    // 20.07–21.08.2026: 25 iş günü, formda 20 gün
    expect(f('M26').message).toContain('25 iş günü');
    expect(f('E02').message).toContain('başlama tarihi');
    expect(f('E09')).toMatchObject({ status: 'hata', severity: 'uyari' });
    expect(f('E10').message).toContain('Uygundur');
  });

  it('staj başlangıcından 20 günden az önce yüklenen belge madde 21 ile geri çevrilir', async () => {
    extracted = { ...goodFields, baslama_tarihi: '15.06.2026', bitis_tarihi: '10.07.2026', onay_tarihi: '01.06.2026' };
    modelVerdicts = {};
    const { f } = await submit({ ...validForm, startDate: '2026-06-15', endDate: '2026-07-10' });
    expect(f('M21').status).toBe('hata');
    expect(f('M21').message).toContain('en geç 26.05.2026');
  });

  it('bilgisayarda üretilmiş PDF\'te ıslak imza ve kaşe olamaz (madde 19, 20, 22)', async () => {
    extracted = { ...goodFields };
    modelVerdicts = {};
    const { body, f } = await submit(validForm, DIGITAL_PDF);
    expect(body.status).toBe('ai_geri_cevirdi');
    for (const id of ['M19', 'M20', 'M22']) {
      expect(f(id)).toMatchObject({ status: 'hata', source: 'kural', method: 'model_pdf' });
      expect(f(id).message).toContain('taranmış bir kâğıt değil');
    }
  });

  it('taranmış sayfaya yapıştırılan ve başka başvuruda tekrar eden resim komisyona işaretlenir', async () => {
    extracted = { ...goodFields };
    modelVerdicts = {};
    const pasted = pdfWithImages([
      { x: 0, y: 0, w: 595, h: 842, px: [60, 84] },
      { x: 380, y: 120, w: 120, h: 60, px: [80, 40], fill: 30 },
    ]);
    const first = await submit(validForm, pasted);
    expect(first.f('M19').status).toBe('kontrol_edilemedi');
    expect(first.f('M19').message).toContain('ayrıca 1 resim');
    const second = await submit(validForm, pasted);
    expect(second.f('M20').message).toContain('başka başvuruların');
    const ek1 = seen.filter((x) => x.kind === 'ek1').at(-1)!;
    expect(ek1.evidence!.join(' ')).toContain('birebir aynı');
  });
});
