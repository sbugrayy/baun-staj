import path from 'node:path';
import { type APIRequestContext, type APIResponse, type Browser, expect, type Page } from '@playwright/test';

/** Sunucunun (apps/api/test/e2e-server.ts) ürettiği sahte belgeler ve depolama klasörü. */
export const belge = (name: string) => path.join(process.env.E2E_DIR!, 'belgeler', name);
export const storage = (...p: string[]) => path.join(process.env.E2E_DIR!, 'storage', ...p);

export const KISI = {
  ayse: 'ayse.yilmaz@ogr.balikesir.edu.tr',
  mehmet: 'mehmet.kaya@ogr.balikesir.edu.tr',
  elif: 'elif.sahin@ogr.balikesir.edu.tr',
  komisyon: 'komisyon@balikesir.edu.tr',
  danisman: 'danisman@balikesir.edu.tr',
  buro: 'stajburosu@balikesir.edu.tr',
} as const;
export type Kisi = keyof typeof KISI;

/** Kişinin kendi tarayıcı oturumu (çerezleri ayrı). 5xx yanıt ve konsol hatası `sorunlar`da birikir. */
export async function oturum(browser: Browser, kim: Kisi): Promise<{ page: Page; api: APIRequestContext; sorunlar: string[] }> {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const sorunlar: string[] = [];
  page.on('console', (m) => {
    // Beklenen 4xx'ler tarayıcıda "Failed to load resource" yazar; durum kodları ayrıca denetleniyor
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) sorunlar.push(`${kim} konsol: ${m.text()}`);
  });
  page.on('pageerror', (e) => sorunlar.push(`${kim} sayfa hatası: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 500) sorunlar.push(`${kim} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  await girisYap(ctx.request, kim);
  return { page, api: ctx.request, sorunlar };
}

export async function girisYap(api: APIRequestContext, kim: Kisi) {
  await bekle(await api.post('/api/auth/mock-login', { data: { email: KISI[kim] } }), 200);
}

/** Durum kodunu denetler; tutmazsa yanıt gövdesini hatada gösterir. Gövdeyi (JSON) döndürür. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bekle(res: APIResponse, status: number): Promise<any> {
  const text = await res.text();
  expect(res.status(), `${res.url()} → ${text.slice(0, 300)}`).toBe(status);
  return res.headers()['content-type']?.includes('json') ? JSON.parse(text) : text;
}

/** Sunucunun saatini ayarlar: başvuru dönemi → staj bitişi → defter son teslimi tek testte yürür. */
export async function saat(api: APIRequestContext, gun: string) {
  await bekle(await api.post('/api/__e2e/clock', { data: { now: `${gun}T09:00:00Z` } }), 200);
}

export const FORM = {
  fullName: 'Ayşe Yılmaz',
  birthDate: '2003-04-12',
  nationalId: '10000000146',
  studentNo: '202113709001',
  phone: '0532 123 45 67',
  email: KISI.ayse,
  internshipNo: 'I',
  internshipType: 'yaz',
  isPaid: false,
  saturdayIncluded: false,
  startDate: '2027-07-12',
  endDate: '2027-08-09',
  declaredDays: 20,
  companyName: 'Ege Dijital Yazılım Hizmetleri A.Ş.',
  isPublicInstitution: false,
  isAbroad: false,
};

export const dosya = (name: string, buffer: Buffer, mimeType = 'application/pdf') => ({ multipart: { file: { name, mimeType, buffer } } });

export async function basvuruAc(api: APIRequestContext, form: object = FORM): Promise<string> {
  return (await bekle(await api.post('/api/applications', { data: { form, kvkkConsent: true } }), 201)).id;
}

/** Ön kontrole gönderir ve arka plan işinin sonucunu bekler; başvuru ayrıntısını döndürür. */
export async function onKontrol(api: APIRequestContext, id: string) {
  await bekle(await api.post(`/api/applications/${id}/submit`), 202);
  await expect.poll(async () => (await bekle(await api.get(`/api/applications/${id}`), 200)).status, { timeout: 30_000 }).not.toBe('on_kontrolde');
  return bekle(await api.get(`/api/applications/${id}`), 200);
}
