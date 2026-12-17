import { type AkademikTakvim, TAKVIM_2025_2026, TAKVIM_2026_2027 } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { takvimBaglantilariniBul } from '../src/calendar/links.js';
import type { Sql } from '../src/db.js';
import type { ChatMessage, LlmProvider } from '../src/llm/types.js';
import { MockProvider } from '../src/llm/mock.js';
import { ek3Xlsx, login, multipartBody, setup, textPdf, TINY_PDF, validForm } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';
const PAGE = 'https://oidb.balikesir.edu.tr/akademik-takvim';

const PAGE_HTML = `
<h2>Akademik Takvim</h2>
<ul>
  <li><a href="https://baunwebapi.balikesir.edu.tr/uploads/2627.pdf">2026-2027 Eğitim-Öğretim Yılı Akademik Takvimi</a></li>
  <li>2025-2026 Eğitim-Öğretim Yılı Akademik Takvimi (29.08.2025 Senato kararı ile güncellendi)
      <a href="https://baunwebapi.balikesir.edu.tr/uploads/2526.pdf"><img src="pdf.png"></a>
      <a href="https://baunwebapi.balikesir.edu.tr/uploads/eski.pdf"></a></li>
  <li><a href="/uploads/2425.pdf">2024-2025 Eğitim-Öğretim Yılı Akademik Takvimi</a></li>
</ul>`;

/** PDF metnindeki yıla göre takvim döndüren sahte LLM. */
class FakeCalendarLlm extends MockProvider implements LlmProvider {
  data: Record<string, AkademikTakvim> = { '2026-2027': TAKVIM_2026_2027, '2025-2026': TAKVIM_2025_2026 };
  calls = 0;
  override async chat(messages: ChatMessage[]): Promise<string> {
    this.calls++;
    const text = messages.at(-1)!.content;
    const year = /PDF METNİ:\n(\d{4}-\d{4})/.exec(text)?.[1];
    const d = year ? this.data[year] : undefined;
    return d ? `İşte takvim:\n${JSON.stringify(d)}` : 'bulamadım';
  }
}

function fakeFetch(opts: { pageStatus?: number } = {}): typeof fetch {
  const pdfs: Record<string, Buffer> = {
    'https://baunwebapi.balikesir.edu.tr/uploads/2627.pdf': textPdf(['2026-2027 Egitim-Ogretim Yili Akademik Takvimi', 'EK-2 Muhendislik Fakultesi']),
    'https://baunwebapi.balikesir.edu.tr/uploads/2526.pdf': textPdf(['2025-2026 Egitim-Ogretim Yili Akademik Takvimi', 'Tum Akademik Birimler']),
  };
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === PAGE) return new Response(PAGE_HTML, { status: opts.pageStatus ?? 200 });
    const pdf = pdfs[url];
    return pdf ? new Response(new Uint8Array(pdf)) : new Response('yok', { status: 404 });
  }) as typeof fetch;
}

describe('takvim bağlantılarını bulma', () => {
  it('her yılın ilk PDF bağlantısını yıl etiketiyle bulur, yeniden eskiye sıralar', () => {
    expect(takvimBaglantilariniBul(PAGE_HTML, PAGE)).toEqual([
      { academicYear: '2026-2027', url: 'https://baunwebapi.balikesir.edu.tr/uploads/2627.pdf' },
      { academicYear: '2025-2026', url: 'https://baunwebapi.balikesir.edu.tr/uploads/2526.pdf' },
      { academicYear: '2024-2025', url: 'https://oidb.balikesir.edu.tr/uploads/2425.pdf' },
    ]);
  });

  it('istemci tarafında çizilen sayfadaki düz bağlantıları da bulur', () => {
    const json = '{"items":[{"title":"2026-2027 Akademik Takvim","file":"https://x.edu.tr/uploads/1.pdf"}]}';
    expect(takvimBaglantilariniBul(json, PAGE)).toEqual([{ academicYear: '2026-2027', url: 'https://x.edu.tr/uploads/1.pdf' }]);
  });
});

describe('akademik takvim yönetimi', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let kcookie: string;
  const llm = new FakeCalendarLlm();
  let fetchImpl = fakeFetch();

  beforeAll(async () => {
    ({ app, sql } = await setup({ llm, today: '2027-06-15', fetchImpl: (...a) => fetchImpl(...a) }));
    kcookie = await login(app, COMMISSION);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  const admin = async () => (await app.inject({ method: 'GET', url: '/api/admin/calendar', headers: { cookie: kcookie } })).json();
  const yazPenceresi = async (year: string) => {
    const a = await admin();
    return a.events.find((e: { kind: string; academicYear: string }) => e.kind === 'staj_basvuru_yaz' && e.academicYear === year);
  };

  it('öğrenci takvim yönetimine erişemez', async () => {
    const cookie = await login(app, STUDENT);
    const res = await app.inject({ method: 'GET', url: '/api/admin/calendar', headers: { cookie } });
    expect(res.statusCode).toBe(403);
  });

  it('önceki yılın kuralını bu yıla uygular ve komisyon onayına sunar', async () => {
    const a = await admin();
    const c = a.calendars.find((x: { academicYear: string }) => x.academicYear === '2026-2027');
    expect(c.status).toBe('taslak');
    expect(c.derived.yaz.basvuru).toEqual({ start: '2027-06-01', end: '2027-07-03' });
    expect(c.derived.yaz.enErkenBaslangic).toBe('2027-07-05');
    expect(c.derived.ogrenme.gozlemler[0]).toMatchObject({ academicYear: '2025-2026', acilis: '2026-06-01', kapanis: '2026-07-15' });
    expect(c.derived.ogrenme.acilisAdaylari[0]).toBe('bahar yarıyıl sonu sınavları başladığı ayın 1’i');
    expect(c.derived.ogrenme.kapanisAdaylari[0]).toBe('bahar bütünleme sınavları bittiği günün ertesi');

    const pencere = await yazPenceresi('2026-2027');
    expect(pencere).toMatchObject({ start: '2027-06-01', end: '2027-07-03', approved: false, source: 'turetilmis' });

    // Onaysız pencere öğrenciye gösterilmez
    const meta = (await app.inject({ method: 'GET', url: '/api/meta/calendar' })).json();
    expect(meta.some((e: { kind: string; academicYear: string }) => e.kind === 'staj_basvuru_yaz' && e.academicYear === '2026-2027')).toBe(false);
    expect(meta.some((e: { kind: string; academicYear: string }) => e.kind === 'staj_basvuru_yaz' && e.academicYear === '2025-2026')).toBe(true);
  });

  it('onaysız takvimde E03 kontrol edilemez; komisyon onaylayınca uygulanır', async () => {
    const cookie = await login(app, STUDENT);
    const submit = async (startDate: string, endDate: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/applications',
        headers: { cookie },
        payload: { form: { ...validForm, startDate, endDate }, kvkkConsent: true },
      });
      const id = res.json().id as string;
      for (const [kind, name, buf, mime] of [
        ['ek1', 'ek1.pdf', TINY_PDF, 'application/pdf'],
        ['ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      ] as const) {
        const m = multipartBody(name, buf, mime);
        await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
      }
      const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
      const findings = sub.json().report.findings as { itemId: string; status: string; message?: string }[];
      return Object.assign(findings.find((f) => f.itemId === 'E03')!, { m26: findings.find((f) => f.itemId === 'M26')! });
    };

    expect((await submit('2027-07-05', '2027-07-30')).status).toBe('kontrol_edilemedi');

    const ap = await app.inject({ method: 'POST', url: '/api/admin/calendar/2026-2027/approve', headers: { cookie: kcookie } });
    expect(ap.statusCode).toBe(200);
    expect(await yazPenceresi('2026-2027')).toMatchObject({ approved: true });

    expect((await submit('2027-07-05', '2027-07-30')).status).toBe('gecti');
    // Madde 26: staj bahar bütünlemesi (28.06–02.07.2027) bittikten sonra başlar
    const erken = await submit('2027-06-28', '2027-07-23');
    expect(erken.m26.status).toBe('hata');
    expect(erken.m26.message).toContain('en erken 03.07.2027');
  });

  it('takvim değişmediyse senkron onayı bozmaz', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(res.json()).toMatchObject({ ok: true, message: 'Değişiklik yok' });
    expect((await admin()).calendars.find((x: { academicYear: string }) => x.academicYear === '2026-2027').status).toBe('onaylandi');
    // Aynı PDF ikinci kez AI'ya gönderilmez
    const before = llm.calls;
    await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(llm.calls).toBe(before);
  });

  it('komisyon türetilen pencereyi düzeltebilir; düzeltme yeniden hesaplamada korunur', async () => {
    const p = await yazPenceresi('2026-2027');
    const put = await app.inject({
      method: 'PUT',
      url: `/api/admin/calendar/events/${p.id}`,
      headers: { cookie: kcookie },
      payload: { start: '2027-06-01', end: '2027-07-05' },
    });
    expect(put.statusCode).toBe(200);
    // Gözlem değişikliği yeniden hesaplamayı tetikler
    await app.inject({
      method: 'PUT',
      url: '/api/admin/calendar/observations/2025-2026',
      headers: { cookie: kcookie },
      payload: { start: '2026-06-01', end: '2026-07-15', source: 'Bölüm duyurusu' },
    });
    expect(await yazPenceresi('2026-2027')).toMatchObject({ end: '2027-07-05', overridden: true });

    const del = await app.inject({ method: 'DELETE', url: `/api/admin/calendar/events/${p.id}/override`, headers: { cookie: kcookie } });
    expect(del.statusCode).toBe(200);
    expect(await yazPenceresi('2026-2027')).toMatchObject({ end: '2027-07-03', overridden: false });
  });

  it('başka bir gözlem kuralı değiştirir', async () => {
    // Bölüm geçen yıl bütünlemenin bittiği gün kapatmış olsaydı
    await app.inject({
      method: 'PUT',
      url: '/api/admin/calendar/observations/2025-2026',
      headers: { cookie: kcookie },
      payload: { start: '2026-06-01', end: '2026-07-14', source: 'Varsayımsal' },
    });
    expect(await yazPenceresi('2026-2027')).toMatchObject({ end: '2027-07-02' });
    await app.inject({
      method: 'PUT',
      url: '/api/admin/calendar/observations/2025-2026',
      headers: { cookie: kcookie },
      payload: { start: '2026-06-01', end: '2026-07-15', source: 'Bölüm duyurusu' },
    });
  });

  it('yalnız içinde bulunulan yılın PDF\'i AI ile okunur; geçmiş yıl onay beklemez', async () => {
    const fetched: string[] = [];
    const base = fakeFetch();
    fetchImpl = (async (input: string | URL | Request) => {
      fetched.push(String(input));
      return base(input);
    }) as typeof fetch;
    await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(fetched.some((u) => u.endsWith('2526.pdf'))).toBe(false);
    fetchImpl = fakeFetch();

    // Geçmiş yılın onayı geri alınsa bile pencereleri uygulanır
    await app.inject({ method: 'POST', url: '/api/admin/calendar/2025-2026/unapprove', headers: { cookie: kcookie } });
    expect(await yazPenceresi('2025-2026')).toMatchObject({ approved: true });
    expect((await admin()).currentYear).toBe('2026-2027');

    const past = multipartBody('takvim.pdf', textPdf(['2025-2026 Egitim-Ogretim Yili Akademik Takvimi']), 'application/pdf');
    const up = await app.inject({
      method: 'POST',
      url: '/api/admin/calendar/upload',
      headers: { cookie: kcookie, ...past.headers },
      payload: past.payload,
    });
    expect(up.statusCode).toBe(422);
  });

  it('sayfada bu yılın takvimi yoksa söyler', async () => {
    fetchImpl = (async (input: string | URL | Request) =>
      String(input) === PAGE ? new Response('<a href="/x.pdf">2025-2026 Akademik Takvim</a>') : fakeFetch()(input)) as typeof fetch;
    const res = await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(res.json()).toMatchObject({ ok: false, message: 'Takvim sayfasında 2026-2027 akademik takvimi henüz yok' });
    fetchImpl = fakeFetch();
  });

  it('yeni takvim yayımlanınca onay düşer, pencereler yeniden hesaplanır, komisyona bildirim gider', async () => {
    llm.data['2026-2027'] = { ...TAKVIM_2026_2027, baharButunleme: { start: '2027-07-05', end: '2027-07-09' } };
    fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('2627.pdf')) return new Response(new Uint8Array(textPdf(['2026-2027 Egitim-Ogretim Yili Akademik Takvimi', 'guncellendi'])));
      return fakeFetch()(input);
    }) as typeof fetch;
    const res = await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(res.json()).toMatchObject({ ok: true, message: 'Güncellenen: 2026-2027' });
    const a = await admin();
    expect(a.calendars.find((x: { academicYear: string }) => x.academicYear === '2026-2027')).toMatchObject({ status: 'taslak', extraction: 'ai' });
    expect(await yazPenceresi('2026-2027')).toMatchObject({ start: '2027-06-01', end: '2027-07-10', approved: false });
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: kcookie } })).json();
    expect(notes[0].title).toBe('Akademik takvim güncellendi');
    llm.data['2026-2027'] = TAKVIM_2026_2027;
  });

  it('takvim sayfası açılamazsa son sürüm korunur ve komisyon uyarılır', async () => {
    fetchImpl = fakeFetch({ pageStatus: 503 });
    const res = await app.inject({ method: 'POST', url: '/api/admin/calendar/sync', headers: { cookie: kcookie } });
    expect(res.json()).toMatchObject({ ok: false });
    const a = await admin();
    expect(a.lastSync).toMatchObject({ ok: false });
    expect(await yazPenceresi('2026-2027')).toBeTruthy();
    const notes = (await app.inject({ method: 'GET', url: '/api/notifications', headers: { cookie: kcookie } })).json();
    expect(notes[0].title).toBe('Akademik takvim çekilemedi');
    fetchImpl = fakeFetch();
  });

  it('PDF elle yüklenebilir; AI okuyamazsa elle giriş önerilir', async () => {
    const ok = multipartBody('takvim.pdf', textPdf(['2026-2027 Egitim-Ogretim Yili Akademik Takvimi', 'elle']), 'application/pdf');
    const r1 = await app.inject({ method: 'POST', url: '/api/admin/calendar/upload', headers: { cookie: kcookie, ...ok.headers }, payload: ok.payload });
    expect(r1.statusCode, r1.body).toBe(200);
    expect(r1.json()).toMatchObject({ academicYear: '2026-2027' });

    const bad = multipartBody('takvim.pdf', textPdf(['Bu bir takvim degil ama yeterince uzun bir metin icerir, en az elli karakter.']), 'application/pdf');
    const r2 = await app.inject({ method: 'POST', url: '/api/admin/calendar/upload', headers: { cookie: kcookie, ...bad.headers }, payload: bad.payload });
    expect(r2.statusCode).toBe(422);
    expect(r2.json().error).toContain('elle girebilirsiniz');
  });

  it('tarihler elle düzeltilebilir; tutarsız tarih reddedilir', async () => {
    const bozuk = { ...TAKVIM_2026_2027, baharFinal: { start: '2027-07-10', end: '2027-07-01' } };
    const r1 = await app.inject({ method: 'PUT', url: '/api/admin/calendar/2026-2027', headers: { cookie: kcookie }, payload: { data: bozuk } });
    expect(r1.statusCode).toBe(400);

    const yeni = { ...TAKVIM_2026_2027, baharFinal: { start: '2027-05-31', end: '2027-06-11' } };
    const r2 = await app.inject({ method: 'PUT', url: '/api/admin/calendar/2026-2027', headers: { cookie: kcookie }, payload: { data: yeni } });
    expect(r2.statusCode, r2.body).toBe(200);
    // Final Mayıs'ta başlarsa başvuru 1 Mayıs'ta açılır
    expect(await yazPenceresi('2026-2027')).toMatchObject({ start: '2027-05-01' });
    const a = await admin();
    expect(a.calendars.find((x: { academicYear: string }) => x.academicYear === '2026-2027')).toMatchObject({ extraction: 'elle', status: 'taslak' });
  });
});
