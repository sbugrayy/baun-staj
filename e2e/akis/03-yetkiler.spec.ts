import { expect, request, test } from '@playwright/test';
import { basvuruAc, bekle, FORM, girisYap, type Kisi, KISI } from './ortak';

/** Her uç × her rol: izinli olmayan rol 403 (başkasının başvurusunda 404), girişsiz istek 401 almalı. */
const X = '00000000-0000-4000-8000-000000000000';
const HEPSI: Kisi[] = ['mehmet', 'komisyon', 'danisman', 'buro'];
const K: Kisi[] = ['komisyon'];

const UCLAR: [method: string, url: string, izinli: Kisi[]][] = [
  ['GET', '/api/applications', HEPSI],
  ['POST', '/api/applications', ['mehmet']],
  ['PUT', `/api/applications/${X}`, ['mehmet']],
  ['DELETE', `/api/applications/${X}`, ['mehmet', 'komisyon']],
  ['POST', `/api/applications/${X}/withdraw`, ['mehmet']],
  ['POST', `/api/applications/${X}/submit`, ['mehmet']],
  ['POST', `/api/applications/${X}/insist`, ['mehmet']],
  ['POST', `/api/applications/${X}/documents/ek1`, ['mehmet']],
  ['DELETE', `/api/applications/${X}/documents/ek1`, ['mehmet']],
  ['POST', `/api/applications/${X}/logbook`, ['mehmet']],
  ['POST', `/api/applications/${X}/decision`, K],
  ['POST', `/api/applications/${X}/signed-ek1`, ['komisyon', 'buro']],
  ['POST', `/api/applications/${X}/logbook/decision`, K],
  ['POST', `/api/applications/${X}/logbook/review`, K],
  ['POST', `/api/applications/${X}/logbook/extension`, K],
  ['POST', `/api/applications/${X}/evaluation-form`, K],
  ['POST', `/api/applications/${X}/evaluation-form/review`, K],
  ['DELETE', `/api/applications/${X}/evaluation-form`, K],
  ['GET', `/api/applications/${X}/evaluation-form/file`, ['komisyon', 'buro']],
  ['GET', '/api/logbooks', ['komisyon', 'danisman']],
  ['GET', '/api/logbook-settings', ['komisyon', 'danisman', 'buro']],
  ['PUT', '/api/logbook-settings', K],
  ['GET', '/api/archive', ['komisyon', 'danisman', 'buro']],
  ['GET', '/api/archive.csv', ['komisyon', 'danisman', 'buro']],
  ['GET', '/api/exports/applications.csv', ['komisyon', 'danisman', 'buro']],
  ['GET', '/api/exports/applications.xlsx', ['komisyon', 'danisman', 'buro']],
  ['GET', '/api/exports/sheets', K],
  ['GET', '/api/bureau/pending', K],
  ['GET', '/api/bureau/preview.xlsx', K],
  ['GET', '/api/bureau/dispatches', ['komisyon', 'buro']],
  ['GET', `/api/bureau/dispatches/${X}`, ['komisyon', 'buro']],
  ['POST', `/api/bureau/dispatches/${X}/retry`, K],
  ['GET', '/api/admin/calendar', K],
  ['PUT', '/api/admin/calendar/2026-2027', K],
  ['PUT', `/api/admin/calendar/events/${X}`, K],
  ['PUT', '/api/admin/calendar/observations/2020-2021', K],
  ['GET', '/api/admin/assistant', K],
  ['POST', '/api/admin/assistant/faq', K],
  ['GET', '/api/sample-templates', K],
  ['POST', '/api/sample-templates', K],
  // Yönetici paneli komisyon üyesine de kapalı
  ['GET', '/api/admin/overview', []],
  ['GET', '/api/admin/users', []],
  ['POST', '/api/admin/users', []],
  ['PUT', `/api/admin/users/${X}`, []],
  ['POST', `/api/admin/users/${X}/link`, []],
  ['POST', `/api/admin/users/${X}/invite`, []],
  ['POST', `/api/admin/users/${X}/active`, []],
  ['POST', '/api/auth/password', HEPSI],
  ['GET', '/api/notifications', HEPSI],
  ['GET', '/api/telegram', HEPSI],
  ['GET', '/api/assistant/messages', HEPSI],
];

test('her uç yalnız yetkili role açık', async ({ baseURL }) => {
  const yanlis: string[] = [];
  const cagir = async (api: Awaited<ReturnType<typeof request.newContext>>, method: string, url: string) =>
    (await api.fetch(url, { method, ...(method === 'GET' || method === 'DELETE' ? {} : { data: {} }) })).status();
  const anonim = await request.newContext({ baseURL });
  for (const [m, u] of UCLAR) {
    const s = await cagir(anonim, m, u);
    if (s !== 401) yanlis.push(`girişsiz ${m} ${u}: ${s}`);
  }
  for (const kim of HEPSI) {
    const api = await request.newContext({ baseURL });
    await girisYap(api, kim);
    for (const [m, u, izinli] of UCLAR) {
      const s = await cagir(api, m, u);
      // Gövdeler bilerek boş: yetkili rol 2xx ya da 400/404/409 alır, hiçbiri 500 olmamalı
      if (izinli.includes(kim) ? s === 401 || s === 403 || s >= 500 : s !== 403) yanlis.push(`${kim} ${m} ${u}: ${s}`);
    }
    await api.dispose();
  }
  expect(yanlis).toEqual([]);
});

test('öğrenci başkasının başvurusunu göremez ve değiştiremez; sahte çerez geçmez', async ({ baseURL }) => {
  const ayse = await request.newContext({ baseURL });
  await girisYap(ayse, 'ayse');
  const id = await basvuruAc(ayse, FORM);
  const mehmet = await request.newContext({ baseURL });
  await girisYap(mehmet, 'mehmet');
  for (const yol of ['', '/logbook', '/documents/ek1', '/signed-ek1', '/logbook/file']) await bekle(await mehmet.get(`/api/applications/${id}${yol}`), 404);
  await bekle(await mehmet.put(`/api/applications/${id}`, { data: { form: FORM } }), 404);
  await bekle(await mehmet.post(`/api/applications/${id}/submit`), 404);
  await bekle(await mehmet.post(`/api/applications/${id}/withdraw`), 404);
  await bekle(await mehmet.delete(`/api/applications/${id}`), 404);

  const { user } = await bekle(await ayse.get('/api/me'), 200);
  expect(user.email).toBe(KISI.ayse);
  const sahte = await request.newContext({ baseURL, extraHTTPHeaders: { cookie: `staj_sid=${user.id}` } });
  await bekle(await sahte.get('/api/applications'), 401);
});
