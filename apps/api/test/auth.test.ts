import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { Sql } from '../src/db.js';
import { createPasswordLink } from '../src/lib/accounts.js';
import { ensureAdmin } from '../src/lib/admin-account.js';
import { passwordProblem } from '../src/lib/password.js';
import { seed } from '../src/lib/seed-data.js';
import { setup } from './helpers.js';

const PAROLA = 'mavi-kapı-1937-deniz';
const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const KOMISYON = 'komisyon@balikesir.edu.tr';
const YONETICI = { email: 'yonetici@ornek.com', fullName: 'Deneme Yöneticisi' };

let app: FastifyInstance;
let sql: Sql;

async function start(env: Record<string, string> = {}) {
  ({ app, sql } = await setup({ env: { AUTH_MODE: 'password', ...env } }));
}
afterEach(async () => {
  await app?.close();
  await sql?.end();
});

const post = (url: string, payload: object, cookie = '', headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload, headers: { ...(cookie ? { cookie } : {}), ...headers } });
const get = (url: string, cookie = '') => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const cookieOf = (res: Awaited<ReturnType<typeof post>>) => {
  const c = res.cookies.find((x) => x.name === 'staj_sid')!;
  return `staj_sid=${c.value}`;
};

/** Bağlantı üretip parola belirler; açılan oturumun çerezini döndürür. */
async function setPassword(email: string, password = PAROLA): Promise<string> {
  const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
  const { path } = await createPasswordLink(sql, u!.id);
  const res = await post('/api/auth/password-link/use', { token: path.split('#')[1], password });
  expect(res.statusCode, res.body).toBe(200);
  return cookieOf(res);
}
async function admin() {
  await ensureAdmin(sql, YONETICI);
  return setPassword(YONETICI.email);
}

describe('parolalı giriş', () => {
  it('parolasız test girişi kapalıdır ve üretimde açılamaz', async () => {
    await start();
    expect((await get('/api/auth/config')).json()).toMatchObject({ mode: 'password' });
    expect((await get('/api/auth/mock-users')).statusCode).toBe(404);
    expect((await post('/api/auth/mock-login', { email: KOMISYON })).statusCode).toBe(404);
    expect(() => loadConfig({ NODE_ENV: 'production', AUTH_MODE: 'mock' } as NodeJS.ProcessEnv)).toThrow(/üretimde/);
    expect(loadConfig({} as NodeJS.ProcessEnv).AUTH_MODE).toBe('password');
  });

  it('parola belirlenir, girilir, çıkınca oturum sunucuda da biter', async () => {
    await start();
    // Parolası olmayan hesaba girilemez
    expect((await post('/api/auth/login', { email: AYSE, password: PAROLA })).statusCode).toBe(401);
    await setPassword(AYSE);

    const res = await post('/api/auth/login', { email: ` ${AYSE.toUpperCase()} `, password: PAROLA });
    expect(res.statusCode).toBe(200);
    const raw = res.cookies.find((c) => c.name === 'staj_sid')!;
    expect(raw).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    const cookie = cookieOf(res);
    expect((await get('/api/me', cookie)).json().user).toMatchObject({ email: AYSE, isAdmin: false });

    // Veritabanında ne parola ne oturum anahtarı açık durur
    const [u] = await sql`SELECT password_hash FROM users WHERE email = ${AYSE}`;
    expect(u!.password_hash).toMatch(/^scrypt\$/);
    const hashes = await sql`SELECT encode(token_hash, 'escape') AS h FROM sessions`;
    expect(hashes.some((h) => h.h.includes(raw.value))).toBe(false);

    await post('/api/auth/logout', {}, cookie);
    expect((await get('/api/applications', cookie)).statusCode).toBe(401);
  });

  it('yanlış parola ile kayıtsız e-posta aynı yanıtı verir; çok denemede 429', async () => {
    await start();
    await setPassword(AYSE);
    const wrong = await post('/api/auth/login', { email: AYSE, password: 'yanlış-parola' });
    const unknown = await post('/api/auth/login', { email: 'yok@ornek.com', password: 'yanlış-parola' });
    expect([wrong.statusCode, wrong.body]).toEqual([unknown.statusCode, unknown.body]);
    // Aynı anda gönderilenler de sınırı aşamaz
    const rest = await Promise.all(Array.from({ length: 10 }, () => post('/api/auth/login', { email: AYSE, password: 'yanlış-parola' })));
    expect(rest.filter((r) => r.statusCode === 401)).toHaveLength(7);
    expect((await post('/api/auth/login', { email: AYSE, password: PAROLA })).statusCode).toBe(429);
    // Başka bir adresten gelen gerçek kullanıcı kilitlenmez
    const other = await post('/api/auth/login', { email: AYSE, password: PAROLA }, '', { 'x-forwarded-for': '203.0.113.7' });
    expect(other.statusCode).toBe(200);
  });

  it('birçok adresten denenen hesap kilitlenir, daha önce giriş yapılan adres etkilenmez', async () => {
    await start();
    await setPassword(AYSE);
    const from = (ip: string, password: string) => post('/api/auth/login', { email: AYSE, password }, '', { 'x-forwarded-for': ip });
    expect((await from('203.0.113.7', PAROLA)).statusCode).toBe(200);
    const tries = [];
    for (let i = 0; i < 52; i++) tries.push((await from(`198.51.100.${i}`, 'yanlış-parola')).statusCode);
    expect(tries.filter((c) => c === 401)).toHaveLength(50);
    expect((await from('198.51.100.200', PAROLA)).statusCode).toBe(429);
    expect((await from('203.0.113.7', PAROLA)).statusCode).toBe(200);
  });

  it('parola bağlantısı tek kullanımlık, süreli; yenisi eskisini geçersiz kılar', async () => {
    await start();
    const [u] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${AYSE}`;
    const eski = (await createPasswordLink(sql, u!.id)).path.split('#')[1];
    const yeni = (await createPasswordLink(sql, u!.id)).path.split('#')[1];
    expect((await post('/api/auth/password-link', { token: eski })).statusCode).toBe(410);
    expect((await post('/api/auth/password-link', { token: yeni })).json()).toEqual({ email: AYSE, fullName: 'Ayşe Yılmaz' });
    // Zayıf parola bağlantıyı harcamaz
    expect((await post('/api/auth/password-link/use', { token: yeni, password: 'kısa' })).statusCode).toBe(400);
    const twice = await Promise.all([1, 2].map(() => post('/api/auth/password-link/use', { token: yeni, password: PAROLA })));
    expect(twice.map((r) => r.statusCode).sort()).toEqual([200, 410]);

    const gecmis = (await createPasswordLink(sql, u!.id)).path.split('#')[1];
    await sql`UPDATE password_links SET expires_at = now() - interval '1 minute'`;
    expect((await post('/api/auth/password-link/use', { token: gecmis, password: PAROLA })).statusCode).toBe(410);
  });

  it('parola değişince diğer oturumlar kapanır', async () => {
    await start();
    const ilk = await setPassword(AYSE);
    const ikinci = cookieOf(await post('/api/auth/login', { email: AYSE, password: PAROLA }));
    expect((await post('/api/auth/password', { current: 'yanlış', next: 'yeşil-orman-2041' }, ikinci)).statusCode).toBe(400);
    const res = await post('/api/auth/password', { current: PAROLA, next: 'yeşil-orman-2041' }, ikinci);
    expect(res.statusCode, res.body).toBe(200);
    expect((await get('/api/applications', ilk)).statusCode).toBe(401);
    expect((await get('/api/applications', ikinci)).statusCode).toBe(401);
    expect((await get('/api/applications', cookieOf(res))).statusCode).toBe(200);
    expect((await post('/api/auth/login', { email: AYSE, password: PAROLA })).statusCode).toBe(401);
  });

  it('süresi dolan oturum geçmez', async () => {
    await start();
    const cookie = await setPassword(AYSE);
    await sql`UPDATE sessions SET expires_at = now() - interval '1 second'`;
    expect((await get('/api/applications', cookie)).statusCode).toBe(401);
  });

  it('başka siteden gelen istek reddedilir, çerez HTTPS arkasında güvenlidir', async () => {
    await start();
    await setPassword(AYSE);
    const body = { email: AYSE, password: PAROLA };
    expect((await post('/api/auth/login', body, '', { host: 'staj.test:8080', origin: 'http://staj.test' })).statusCode).toBe(403);
    expect((await post('/api/auth/login', body, '', { host: 'staj.test', origin: 'null' })).statusCode).toBe(403);
    const http = await post('/api/auth/login', body, '', { host: 'staj.test:8080', origin: 'http://staj.test:8080' });
    expect(http.statusCode).toBe(200);
    expect(http.cookies[0]!.secure).toBeUndefined();
    const https = await post('/api/auth/login', body, '', { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'staj.test', origin: 'https://staj.test' });
    expect(https.cookies[0]!.secure).toBe(true);
  });

  it('zayıf parolaları geri çevirir', () => {
    const u = { email: 'ayse.yilmaz@ogr.balikesir.edu.tr', studentNo: '202113709001' };
    for (const p of ['kisa', 'aaaaaaaaaaaa', '1234567890', 'ayse.yilmaz99', 'x202113709001', 'Qwertyuiop1', 'x'.repeat(201)]) expect(passwordProblem(p, u), p).not.toBeNull();
    expect(passwordProblem(PAROLA, u)).toBeNull();
  });
});

describe('yönetici', () => {
  it('tek yönetici olur; var olan hesap ya da ikinci kişi yönetici yapılamaz', async () => {
    await start();
    await expect(ensureAdmin(sql, {})).rejects.toThrow(/--eposta/);
    await expect(ensureAdmin(sql, { email: KOMISYON, fullName: 'X Y' })).rejects.toThrow(/kayıtlı/);
    const a = await ensureAdmin(sql, YONETICI);
    expect((await ensureAdmin(sql, {})).id).toBe(a.id);
    await expect(ensureAdmin(sql, { email: 'baska@ornek.com', fullName: 'Başka Biri' })).rejects.toThrow(/zaten var/);
    await expect(sql`UPDATE users SET is_admin = true WHERE email = ${KOMISYON}`).rejects.toThrow();
  });

  it('paneli yalnız yönetici açar; yönetici komisyonun her ucunu görür', async () => {
    await start();
    const yonetici = await admin();
    const komisyon = await setPassword(KOMISYON);
    for (const url of ['/api/admin/overview', '/api/admin/users']) {
      expect((await get(url)).statusCode).toBe(401);
      expect((await get(url, komisyon)).statusCode).toBe(403);
      expect((await get(url, yonetici)).statusCode).toBe(200);
    }
    for (const url of ['/api/applications', '/api/logbooks', '/api/archive', '/api/bureau/pending', '/api/bureau/dispatches', '/api/admin/calendar', '/api/admin/assistant', '/api/sample-templates']) {
      expect((await get(url, yonetici)).statusCode, url).toBe(200);
    }
    // Parola özeti hiçbir yanıtta yoktur
    expect((await get('/api/admin/users', yonetici)).body).not.toContain('scrypt');
  });

  it('hesap açar, düzenler, kapatır; kapatılan kişi anında çıkar', async () => {
    await start();
    const y = await admin();
    const yeni = { fullName: 'Deniz Örnek', email: 'Yeni.Ogrenci@Ornek.com', role: 'ogrenci', studentNo: '202399900011' };
    expect((await post('/api/admin/users', { ...yeni, studentNo: '' }, y)).statusCode).toBe(400);
    expect((await post('/api/admin/users', { ...yeni, email: AYSE }, y)).json().error).toMatch(/e-posta/);
    expect((await post('/api/admin/users', { ...yeni, studentNo: '202113709001' }, y)).json().error).toMatch(/öğrenci numarası/);
    const res = await post('/api/admin/users', yeni, y);
    expect(res.statusCode, res.body).toBe(201);
    const { id, link } = res.json();
    const deniz = cookieOf(await post('/api/auth/password-link/use', { token: link.path.split('#')[1], password: PAROLA }));
    expect((await get('/api/me', deniz)).json().user).toMatchObject({ email: 'yeni.ogrenci@ornek.com', role: 'ogrenci' });

    const put = await app.inject({ method: 'PUT', url: `/api/admin/users/${id}`, headers: { cookie: y }, payload: { fullName: 'Deniz Yeni', email: 'yeni.ogrenci@ornek.com', studentNo: '202399900011', role: 'komisyon', isAdmin: true } });
    expect(put.statusCode).toBe(200);
    expect((await get('/api/me', deniz)).json().user).toMatchObject({ fullName: 'Deniz Yeni', role: 'ogrenci', isAdmin: false });

    await sql`UPDATE users SET telegram_chat_id = '42' WHERE id = ${id}`;
    expect((await post(`/api/admin/users/${id}/active`, { active: false }, y)).statusCode).toBe(200);
    expect((await get('/api/applications', deniz)).statusCode).toBe(401);
    expect((await post('/api/auth/login', { email: 'yeni.ogrenci@ornek.com', password: PAROLA })).statusCode).toBe(401);
    expect((await post(`/api/admin/users/${id}/link`, {}, y)).statusCode).toBe(409);
    expect((await sql`SELECT telegram_chat_id FROM users WHERE id = ${id}`)[0]!.telegram_chat_id).toBeNull();

    const [me] = await sql`SELECT id FROM users WHERE is_admin`;
    expect((await post(`/api/admin/users/${me!.id}/active`, { active: false }, y)).statusCode).toBe(409);
    const types = (await get('/api/admin/overview', y)).json().accounts.map((a: { type: string }) => a.type);
    expect(types).toEqual(expect.arrayContaining(['hesap_acildi', 'hesap_kapatildi', 'giris_basarisiz', 'parola_belirlendi']));
  });

  it('her dağıtımda çalışan seed yöneticinin değişikliğini ezmez', async () => {
    await start();
    await sql`UPDATE users SET full_name = 'Değişen Ad', email = 'yeni@ornek.com' WHERE email = ${AYSE}`;
    await seed(sql);
    const rows = await sql`SELECT full_name FROM users WHERE student_no = '202113709001'`;
    expect(rows.map((r) => r.full_name)).toEqual(['Değişen Ad']);
  });
});
