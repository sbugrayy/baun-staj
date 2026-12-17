import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
    expect(st).toMatchObject({ canUpload: false, state: 'devam_ediyor', logbook: null });
  });

  it('PDF dışındaki dosyayı reddeder', async () => {
    const res = await upload(app, student, `/api/applications/${id}/logbook`, Buffer.from('\x89PNG\r\n\x1a\nxxxx', 'latin1'), 'defter.png', 'image/png');
    expect(res.statusCode).toBe(415);
  });

  it('eksiksiz defteri inceler, özetler ve komisyona bildirir', async () => {
    const res = await upload(app, student, `/api/applications/${id}/logbook`, defterPdf(WORKDAYS));
    expect(res.statusCode).toBe(201);
    const { report, version } = res.json();
    expect(version).toBe(1);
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
    const codes = res.json().report.analysis.warnings.map((w: { code: string }) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['D03', 'D06']));
    const list = (await app.inject({ method: 'GET', url: '/api/logbooks?status=komisyon_bekliyor', headers: { cookie: komisyon } })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ version: 2, warningCount: 2, hasAi: true, hasEvaluation: false });
  });

  it('AI hata verirse kural raporu yine kaydedilir; komisyon yeniden inceletebilir', async () => {
    llm.fail = true;
    const r1 = (await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/review`, headers: { cookie: komisyon } })).json();
    expect(r1.report.ai).toBeNull();
    expect(r1.report.aiError).toContain('üretilemedi');
    expect(r1.report.analysis.missingDates).toHaveLength(5);
    llm.fail = false;
    const st = (await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/review`, headers: { cookie: student } }));
    expect(st.statusCode).toBe(403);
    const r2 = (await app.inject({ method: 'POST', url: `/api/applications/${id}/logbook/review`, headers: { cookie: komisyon } })).json();
    expect(r2.report.ai).not.toBeNull();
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

  it('sicil fişini komisyon/staj bürosu arşivler; öğrenci yalnızca ulaştığını görür', async () => {
    const q = 'receivedVia=kapali_zarf&receivedOn=2026-08-31&employerResult=olumlu';
    expect((await upload(app, student, `/api/applications/${id}/evaluation-form?${q}`, TINY_PDF, 'sicil.pdf')).statusCode).toBe(403);
    expect((await upload(app, buro, `/api/applications/${id}/evaluation-form?receivedVia=x&receivedOn=2026-08-31`, TINY_PDF)).statusCode).toBe(400);
    expect((await upload(app, buro, `/api/applications/${id}/evaluation-form?${q}`, TINY_PDF, 'sicil.pdf')).statusCode).toBe(201);

    const st = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: student } })).json();
    expect(st.state).toBe('tamamlandi');
    expect(st.evaluationForm).toEqual({ receivedOn: '2026-08-31' });
    const staff = (await app.inject({ method: 'GET', url: `/api/applications/${id}/logbook`, headers: { cookie: komisyon } })).json();
    expect(staff.evaluationForm).toMatchObject({ receivedVia: 'kapali_zarf', employerResult: 'olumlu', uploadedByName: 'Fakülte Staj Bürosu' });

    expect((await app.inject({ method: 'GET', url: `/api/applications/${id}/evaluation-form/file`, headers: { cookie: student } })).statusCode).toBe(403);
    const file = await app.inject({ method: 'GET', url: `/api/applications/${id}/evaluation-form/file`, headers: { cookie: komisyon } });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: student } })).json();
    expect(notes[0].title).toBe('Sicil fişiniz ulaştı');
  });

  it('arşiv kapanış durumunu listeler ve CSV verir', async () => {
    const res = (await app.inject({ method: 'GET', url: '/api/archive?year=2026', headers: { cookie: komisyon } })).json();
    expect(res.years).toEqual([2026]);
    const row = res.rows.find((r: { applicationId: string }) => r.applicationId === id);
    expect(row).toMatchObject({ state: 'tamamlandi', acceptedDays: 15, logbookStatus: 'kabul', evaluationReceivedOn: '2026-08-31' });
    const filtered = (await app.inject({ method: 'GET', url: '/api/archive?state=devam_ediyor', headers: { cookie: komisyon } })).json();
    expect(filtered.rows).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/archive', headers: { cookie: student } })).statusCode).toBe(403);
    const csv = await app.inject({ method: 'GET', url: '/api/archive.csv?q=yılmaz', headers: { cookie: buro } });
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.charCodeAt(0)).toBe(0xfeff);
    expect(csv.body).toContain('Öğrenci No;Ad Soyad');
    expect(csv.body).toContain('202113709001;Ayşe Yılmaz;Staj-I;Yaz;Örnek Yazılım A.Ş.;03.08.2026;28.08.2026;20;15;Defter kabul edildi;31.08.2026;olumlu;Tamamlandı');
  });
});
