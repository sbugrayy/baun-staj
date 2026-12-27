import { rename } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { MockProvider } from '../src/llm/mock.js';
import type { LogbookSummaryInput } from '../src/llm/types.js';
import { login, multipartBody, setup, TINY_PDF, textPdf, validForm } from './helpers.js';

const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const KOMISYON = 'komisyon@balikesir.edu.tr';
const BURO = 'stajburosu@balikesir.edu.tr';

/** 3–28 Ağustos 2026 arası Pzt–Cuma 20 iş günü (bu aralıkta resmi tatil yok). */
const WORKDAYS = (() => {
  const out: string[] = [];
  for (let d = new Date(Date.UTC(2026, 7, 3)); d <= new Date(Date.UTC(2026, 7, 28)); d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
})();
/** Her gün farklı içerik (kopya kayıt uyarısı çıkmasın diye). */
const WORK = [
  'Oryantasyon egitimi aldim, gelistirme ortamini kurdum ve Git deposunu klonladim',
  'Docker compose ile test ortamini ayaga kaldirdim, kapsayici gunluklerini incelemeyi ogrendim',
  'PostgreSQL siparis tablolarinin semasini inceledim, yavas sorgulara indeks ekledim',
  'React ile musteri listesi ekraninin filtre bilesenini yazdim',
  'REST servisine sayfalama ekledim ve hata kodlarini belgeledim',
  'Jest ile yirmi birim testi yazdim, iki hatayi ortaya cikardim',
  'Linux sunucuda cron gorevlerini ve disk kullanimini izledim',
  'Python betigiyle kullanici geri bildirimlerini siniflandirdim',
  'Swagger belgelerini guncelledim, kidemli muhendisle kod incelemesi yaptik',
  'Postman koleksiyonu hazirlayip mobil API isteklerini test ettim',
  'Sprint planlama toplantisina katildim, yeni gorevlerimi aldim',
  'Giris sayfasindaki oturum zaman asimi hatasini duzelttim',
  'Raporlama modulune Excel disa aktarma ozelligini ekledim',
  'Surekli entegrasyon hattindaki basarisiz derleme adimini onardim',
  'Veritabani yedekleme betigini yazip geri yukleme denemesi yaptim',
  'Kullanici yetkilendirme rollerini tasarlayan ekibe destek verdim',
  'Performans olcumu icin yuk testi senaryolari hazirladim',
  'Bildirim servisine e-posta sablonlari ekledim',
  'Kod tabanindaki eski bagimliliklari guncelleyip uyumluluk testlerini calistirdim',
  'Staj sorumluma yaptigim isleri anlatan bir sunum yaptim',
];
const tr = (iso: string) => iso.split('-').reverse().join('.');

function defterPdf(dates: string[]): Buffer {
  return textPdf([
    'STAJ DEFTERI - Ayse Yilmaz - 202113709001 - Ornek Yazilim A.S.',
    ...dates.flatMap((d, i) => [`Tarih: ${tr(d)}`, `${WORK[i % WORK.length]}.`]),
  ]);
}

async function upload(app: FastifyInstance, cookie: string, url: string, buf: Buffer, name = 'defter.pdf', mime = 'application/pdf') {
  const m = multipartBody(name, buf, mime);
  return app.inject({ method: 'POST', url, headers: { cookie, ...m.headers }, payload: m.payload });
}

/** Arka plandaki incelemenin bitmesini bekler, sayfanın gördüğü kapanış durumunu döndürür. */
async function reviewed(app: FastifyInstance, cookie: string, id: string) {
  await app.reviews.idle();
  return (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie } })).json();
}

/** Komisyon "Yeniden incele" der ve sonucu bekler. */
async function rerun(app: FastifyInstance, cookie: string, id: string, what: 'logbook' | 'evaluation-form') {
  const res = await app.inject({ method: 'POST', url: `/api/applications/${id}/${what}/review`, headers: { cookie } });
  expect(res.statusCode).toBe(202);
  return reviewed(app, cookie, id);
}

async function approved(sql: Sql, form: typeof validForm): Promise<string> {
  const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${AYSE}`;
  const [a] = await sql<{ id: string }[]>`
    INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
    VALUES (${u!.id}, 'komisyon_onayladi', ${sql.json(form)}, ${form.internshipType}, ${form.startDate}, ${form.endDate}, now(), now())
    RETURNING id`;
  return a!.id;
}

class SpyLlm extends MockProvider {
  calls: LogbookSummaryInput[] = [];
  fail = false;
  override async summarizeLogbook(input: LogbookSummaryInput) {
    this.calls.push(input);
    if (this.fail) throw new Error('HTTP 503');
    return super.summarizeLogbook(input);
  }
}

describe('staj defteri ve sicil fişi', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const llm = new SpyLlm();
  let student: string;
  let komisyon: string;
  let buro: string;
  let id: string;

  beforeAll(async () => {
    ({ app, sql } = await setup({ llm, today: '2026-09-01' }));
    student = await login(app, AYSE);
    komisyon = await login(app, KOMISYON);
    buro = await login(app, BURO);
    id = await approved(sql, validForm);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('staj bitmeden ya da onaysız başvuruda defter yüklenmez', async () => {
    const future = await approved(sql, { ...validForm, startDate: '2026-09-07', endDate: '2026-10-02' });
    const res = await upload(app, student, `/api/applications/${future}/logbook`, defterPdf(WORKDAYS));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('staj bitince');
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${future}/logbook`, headers: { cookie: student } })).json();
    expect(st).toMatchObject({ canUpload: false, state: 'baslamadi', logbook: null });
  });

  it('PDF dışındaki dosyayı reddeder', async () => {
    const res = await upload(app, student, `/api/applications/${id}/logbook`, Buffer.from('\x89PNG\r\n\x1a\nxxxx', 'latin1'), 'defter.png', 'image/png');
    expect(res.statusCode).toBe(415);
  });

  it('eksiksiz defteri inceler, özetler ve komisyona bildirir', async () => {
    const res = await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ version: 1, reviewPending: true });
    const { review: report } = await reviewed(app, student, id);
    expect(report.analysis.validEntryDays).toBe(20);
    expect(report.analysis.warnings.filter((w: { severity: string }) => w.severity === 'uyari')).toEqual([]);
    expect(report.ai.summary).toContain('20 günlük kayıt');
    expect(report.ai.technologies).toEqual(expect.arrayContaining(['Git', 'Docker', 'PostgreSQL']));
    expect(llm.calls.at(-1)!.ctx).toMatchObject({ declaredDays: 20, companyName: 'Örnek Yazılım A.Ş.' });

    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: komisyon } })).json();
    expect(notes[0].title).toBe('Staj defteri yüklendi');
    expect(notes[0].body).toContain('tarih/gün uyarısı yok');
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st).toMatchObject({ state: 'inceleniyor', canUpload: true, logbook: { status: 'komisyon_bekliyor', pageCount: 1 } });
    expect(st.logbook.storagePath).toBeUndefined();
  });

  it('komisyon kararından önce yeniden yükleme yeni sürüm ve yeni rapor üretir', async () => {
    const res = await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS.slice(0, 15)));
    expect(res.json().version).toBe(2);
    const codes = (await reviewed(app, student, id)).review.analysis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['D03', 'D06']));
    const list = (await app.inject({ method: 'GET', url: '/api/logbooks?status=komisyon_bekliyor', headers: { cookie: komisyon } })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ version: 2, warningCount: 2, hasAi: true, hasEvaluation: false });
  });

  it('AI hata verirse kural raporu yine kaydedilir; komisyon yeniden inceletebilir', async () => {
    llm.fail = true;
    const r1 = await rerun(app, komisyon, id, 'logbook');
    expect(r1.review.ai).toBeNull();
    expect(r1.review.aiError).toContain('üretilemedi');
    expect(r1.review.analysis.missingDates).toHaveLength(5);
    llm.fail = false;
    const st = (await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/review`, headers: { cookie: student } }));
    expect(st.statusCode).toBe(403);
    const r2 = await rerun(app, komisyon, id, 'logbook');
    expect(r2.review.ai).not.toBeNull();
  });

  it('defter dosyası diskte yoksa yeniden inceleme 404 verir, önceki rapor korunur', async () => {
    const [lb] = await sql<{ storagePath: string }[]>`SELECT storage_path AS "storagePath" FROM logbooks WHERE application_id = ${id}`;
    const backup = `${lb!.storagePath}.yedek`;
    await rename(lb!.storagePath, backup);
    const before = await sql`SELECT count(*)::int AS n FROM logbook_reviews`;
    const res = await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/review`, headers: { cookie: komisyon } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toContain('bulunamadı');
    const after = await sql`SELECT count(*)::int AS n FROM logbook_reviews`;
    expect(after[0]!.n).toBe(before[0]!.n);
    await rename(backup, lb!.storagePath);
  });

  it('komisyon eksik günü gerekçeyle sayar; karar öğrenciye bildirilir ve defter kilitlenir', async () => {
    const noNote = await app.inject({
      method: 'POST', url: `/api/applications/${id}/logbook/decision`, headers: { cookie: komisyon },
      payload: { decision: 'kabul', acceptedDays: 15 },
    });
    expect(noNote.statusCode).toBe(400);
    const tooMany = await app.inject({
      method: 'POST', url: `/api/applications/${id}/logbook/decision`, headers: { cookie: komisyon },
      payload: { decision: 'kabul', acceptedDays: 25, note: 'fazla' },
    });
    expect(tooMany.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'POST', url: `/api/applications/${id}/logbook/decision`, headers: { cookie: komisyon },
      payload: { decision: 'kabul', acceptedDays: 15, note: 'Son haftanın kaydı yok, 15 gün sayıldı.' },
    });
    expect(ok.json()).toEqual({ status: 'kabul', acceptedDays: 15 });
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: student } })).json();
    expect(notes[0].title).toBe('Staj defteri: Defter kabul edildi');
    expect(notes[0].body).toContain('20 günün 15 günü');
    const again = await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS));
    expect(again.statusCode).toBe(409);
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st).toMatchObject({ state: 'sicil_bekleniyor', canUpload: false });
  });

  it('sicil fişini komisyon zarfı açıp yükler, AI inceler; öğrenci yalnızca ulaştığını görür', async () => {
    const q = 'receivedVia=kapali_zarf&receivedOn=2026-08-31&employerResult=olumlu';
    const sicil = textPdf([
      'STAJ SICIL FISI',
      'Ogrenci: Ayse Yilmaz',
      'Ogrenci No: 202113709001',
      'Isyeri: Ornek Yazilim A.S.',
      'Devam ettigi gun: 18   Devamsizlik: 2',
      'Genel degerlendirme: BASARILI',
      'Staj sorumlusu: Imza [imzali]',
    ]);
    expect((await upload(app, student, `/api/applications/${id}/evaluation-form?${q}`, sicil, 'sicil.pdf')).statusCode).toBe(403);
    expect((await upload(app, buro, `/api/applications/${id}/evaluation-form?${q}`, sicil, 'sicil.pdf')).statusCode).toBe(403);
    expect((await upload(app, komisyon, `/api/applications/${id}/evaluation-form?receivedVia=x&receivedOn=2026-08-31`, sicil)).statusCode).toBe(400);
    const up = await upload(app, komisyon, `/api/applications/${id}/evaluation-form?${q}`, sicil, 'sicil.pdf');
    expect(up.statusCode).toBe(201);
    const ai = (await reviewed(app, komisyon, id)).evaluationForm.aiReport;
    expect(ai.extract).toMatchObject({ studentNo: '202113709001', attendedDays: 18, overallResult: 'olumlu', hasSignature: true, hasStamp: false });
    // E04: 18 < 20 beyan; E09: defterde 15 gün kabul edilebilir kayıt var; E06: devamsızlık (öncelikli, varsayılan açık)
    expect(ai.warnings.map((w: { code: string }) => w.code)).toEqual(['E03', 'E04', 'E09', 'E06']);

    const kn = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: komisyon } })).json();
    expect(kn[0].title).toBe('Sicil fişinde dikkat edilecek nokta');
    expect(kn[0].body).toContain('18 gün devam');

    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st.state).toBe('tamamlandi');
    expect(st.evaluationForm).toEqual({ receivedOn: '2026-08-31' });
    const staff = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: komisyon } })).json();
    expect(staff.evaluationForm).toMatchObject({ receivedVia: 'kapali_zarf', employerResult: 'olumlu', uploadedByName: 'Dr. Öğr. Üyesi Komisyon Üyesi' });
    expect(staff.evaluationForm.aiReport.warnings).toHaveLength(4);
    // Danışman fişin yalnız alındığını görür; içeriği komisyon ve staj bürosuna açıktır
    const danisman = await login(app, 'danisman@balikesir.edu.tr');
    const adv = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: danisman } })).json();
    expect(adv.evaluationForm).toEqual({ receivedOn: '2026-08-31', receivedVia: 'kapali_zarf' });
    const arsiv = (await app.inject({ method: 'GET', url: '/api/archive', headers: { cookie: danisman } })).json();
    expect(arsiv.rows.length).toBeGreaterThan(0);
    expect(arsiv.rows.every((r: { employerResult: string | null }) => r.employerResult === null)).toBe(true);
    const defterler = (await app.inject({ method: 'GET', url: '/api/logbooks', headers: { cookie: danisman } })).json();
    expect(defterler.every((r: { evaluationIssues: number }) => r.evaluationIssues === 0)).toBe(true);

    expect((await app.inject({ method: 'GET', url: `/api/applications/${id}/evaluation-form/file`, headers: { cookie: student } })).statusCode).toBe(403);
    const file = await app.inject({ method: 'GET', url: `/api/applications/${id}/evaluation-form/file`, headers: { cookie: buro } });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: student } })).json();
    expect(notes[0].title).toBe('Sicil fişiniz ulaştı');
  });

  it('ek kurallar komisyon kapatınca uygulanmaz; zarf mühürsüzse uyarır', async () => {
    const off = await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: komisyon }, payload: { enabledRules: [] } });
    expect(off.json().enabledRules).toEqual([]);
    const r = await rerun(app, komisyon, id, 'evaluation-form');
    expect(r.evaluationForm.aiReport.warnings.map((w: { code: string }) => w.code)).toEqual(['E03', 'E04', 'E09']);
    await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: komisyon }, payload: { enabledRules: ['E_ISYERI_TARIH', 'E_OLUMSUZ_ONCELIK'] } });
    expect((await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: buro }, payload: { enabledRules: [] } })).statusCode).toBe(403);

    const sicil = textPdf(['Ogrenci No: 202113709001', 'Devam ettigi gun: 15', 'Imza Kase']);
    const up = await upload(app, komisyon, `/api/applications/${id}/evaluation-form?receivedOn=2026-08-31&sealed=false`, sicil, 'sicil.pdf');
    expect(up.statusCode).toBe(201);
    expect((await reviewed(app, komisyon, id)).evaluationForm.aiReport.warnings.map((w: { code: string }) => w.code)).toEqual(['E10', 'E04']);
  });

  it('arşiv kapanış durumunu listeler ve CSV verir', async () => {
    const res = (await app.inject({ method: 'GET', url: '/api/archive?year=2026', headers: { cookie: komisyon } })).json();
    expect(res.years).toEqual([2026]);
    const row = res.rows.find((r: { applicationId: string }) => r.applicationId === id);
    expect(row).toMatchObject({ state: 'tamamlandi', acceptedDays: 15, logbookStatus: 'kabul', evaluationReceivedOn: '2026-08-31' });
    const filtered = (await app.inject({ method: 'GET', url: '/api/archive?state=baslamadi', headers: { cookie: komisyon } })).json();
    expect(filtered.rows).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/archive', headers: { cookie: student } })).statusCode).toBe(403);
    const csv = await app.inject({ method: 'GET', url: '/api/archive.csv?q=yılmaz', headers: { cookie: buro } });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.charCodeAt(0)).toBe(0xfeff);
    expect(csv.body).toContain('Öğrenci No;Ad Soyad');
    expect(csv.body).toContain('202113709001;Ayşe Yılmaz;Staj-I;Yaz;Örnek Yazılım A.Ş.;03.08.2026;28.08.2026;20;15;Defter kabul edildi;31.08.2026;;Tamamlandı');
  });
});

describe('defter son teslim tarihi ve taranmış defter', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const llm = new SpyLlm();
  let student: string;
  let komisyon: string;

  beforeAll(async () => {
    ({ app, sql } = await setup({ llm, today: '2026-11-02' }));
    student = await login(app, AYSE);
    komisyon = await login(app, KOMISYON);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  // Önceki testin arka planda süren incelemesi bu testin bildirimlerine karışmasın
  afterEach(() => app.reviews.idle());

  it('31 Ekim geçtiyse ilk defter kabul edilmez; komisyon günü değiştirebilir', async () => {
    const id = await approved(sql, validForm);
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st).toMatchObject({ deadline: '2026-10-31', canUpload: false, state: 'defter_suresi_gecti' });
    const res = await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toContain('31.10.2026');

    const bad = await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: komisyon }, payload: { deadline: '02-30' } });
    expect(bad.statusCode).toBe(400);
    await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: komisyon }, payload: { deadline: '11-15' } });
    expect((await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS))).statusCode).toBe(201);
    await app.inject({ method: 'PUT', url: '/api/logbook-settings', headers: { cookie: komisyon }, payload: { deadline: '10-31' } });

    // Süre geçtikten sonra komisyonun istediği düzeltme yine yüklenebilir
    await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/decision`, headers: { cookie: komisyon }, payload: { decision: 'duzeltme', note: 'İmzalar eksik.' } });
    expect((await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS))).statusCode).toBe(201);
    const list = (await app.inject({ method: 'GET', url: '/api/logbooks?status=yuklenmedi', headers: { cookie: komisyon } })).json();
    expect(list).toEqual([]);
  });

  it('komisyon mazeretli öğrenciye süre uzatır', async () => {
    const id = await approved(sql, { ...validForm, startDate: '2026-07-06', endDate: '2026-07-31', declaredDays: 19 });
    expect((await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS))).statusCode).toBe(409);
    const noNote = await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/extension`, headers: { cookie: komisyon }, payload: { until: '2026-11-20' } });
    expect(noNote.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/extension`, headers: { cookie: komisyon }, payload: { until: '2026-11-20', note: 'Sağlık raporu sundu.' } });
    expect(ok.statusCode).toBe(200);
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st).toMatchObject({ deadline: '2026-11-20', canUpload: true, state: 'defter_bekleniyor', extension: { until: '2026-11-20' } });
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: student } })).json();
    expect(notes[0].title).toBe('Defter teslim süreniz uzatıldı');
    expect((await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS))).statusCode).toBe(201);
  });

  it('aynı işyerindeki başka öğrencinin defteriyle aynı kayıtları komisyona gösterir, öğrenciye adını göstermez', async () => {
    await sql`UPDATE settings SET value = '"12-31"' WHERE key = 'defter_son_teslim'`;
    const [m] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = 'mehmet.kaya@ogr.balikesir.edu.tr'`;
    const [other] = await sql<{ id: string }[]>`
      INSERT INTO applications (student_id, status, form, internship_type, start_date, end_date, kvkk_consent_at, submitted_at)
      VALUES (${m!.id}, 'komisyon_onayladi', ${sql.json({ ...validForm, fullName: 'Mehmet Kaya', studentNo: '202113709002', companyName: 'ÖRNEK YAZILIM A.Ş' })}, 'yaz', '2026-08-03', '2026-08-28', now(), now())
      RETURNING id`;
    const mehmet = await login(app, 'mehmet.kaya@ogr.balikesir.edu.tr');
    expect((await upload(app, mehmet, `/api/applications/${other!.id}/logbook`, defterPdf(WORKDAYS))).statusCode).toBe(201);
    await app.reviews.idle();
    // Ayşe'nin ilk testteki defteri aynı içerikte; yeniden incelenince eşleşme bulunur
    const [ayseApp] = await sql<{ id: string }[]>`SELECT a.id FROM applications a JOIN logbooks l ON l.application_id = a.id JOIN users u ON u.id = a.student_id
                                                   WHERE u.email = ${AYSE} AND a.start_date = '2026-08-03'`;
    const r = await rerun(app, komisyon, ayseApp!.id, 'logbook');
    const d13 = r.review.analysis.warnings.find((w: { code: string }) => w.code === 'D13');
    expect(d13.related).toEqual([other!.id]);
    const st = (await app.inject({ method: 'GET', url: `/api/applications/${ayseApp!.id}/logbook`, headers: { cookie: student } })).json();
    const sd13 = st.review.analysis.warnings.find((w: { code: string }) => w.code === 'D13');
    expect(sd13.related).toBeUndefined();
  });

  it('metni olmayan (taranmış) defteri sayfa sayfa AI ile okuyup denetler', async () => {
    const id = await approved(sql, { ...validForm, startDate: '2026-08-31', endDate: '2026-09-25', declaredDays: 20 });
    await sql`INSERT INTO settings (key, value) VALUES ('defter_son_teslim', '"12-31"') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    const seen: number[] = [];
    llm.transcribePages = async (images, first) => {
      seen.push(first, images.length);
      return `=== Sayfa ${first} ===\nTarih: 31.08.2026\nOryantasyon egitimi aldim ve gelistirme ortamini kurdum, ekip ile tanistim.\nTarih: 01.09.2026\nGit deposunu klonladim, ilk hata kaydini inceleyip duzeltme istegi actim.`;
    };
    const res = await upload(app, student, `/api/applications/${id}/logbook`, TINY_PDF, 'tarama.pdf');
    expect(res.statusCode).toBe(201);
    const r = (await reviewed(app, student, id)).review;
    expect(seen).toEqual([1, 1]);
    expect(r.textSource).toBe('ai_okuma');
    expect(r.ocrPages).toBe(1);
    expect(r.analysis.validEntryDays).toBe(2);
    const codes = r.analysis.warnings.map((w: { code: string }) => w.code);
    expect(codes[0]).toBe('D11');
    expect(codes).toContain('D03');
    expect(codes).toContain('D12');
    expect(r.analysis.warnings.find((w: { code: string }) => w.code === 'D12').message).toContain('imza görünmeyen sayfalar: 1');
    expect(llm.calls.at(-1)!.text).toContain('Oryantasyon');
  });
});
