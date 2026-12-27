import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { createPasswordLink } from '../src/lib/accounts.js';
import { ensureAdmin } from '../src/lib/admin-account.js';
import type { Mailer, MailMessage } from '../src/mail/mailer.js';
import { setup } from './helpers.js';

const PAROLA = 'mavi-kapı-1937-deniz';
const NO = '202413709911';
const EPOSTA = `${NO}@baun.edu.tr`;
const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const ADRES = 'https://staj.ornek.test';

let app: FastifyInstance;
let sql: Sql;
let sent: MailMessage[];
let broken: boolean;

async function start(env: Record<string, string> = {}) {
  sent = [];
  broken = false;
  const mailer: Mailer = {
    kind: 'smtp',
    async send(msg) {
      if (broken) throw new Error('bağlantı yok');
      sent.push(msg);
      return { transport: 'smtp', messageId: 'x' };
    },
  };
  ({ app, sql } = await setup({ mailer, env: { AUTH_MODE: 'password', PUBLIC_URL: `${ADRES}/`, ...env } }));
}
afterEach(async () => {
  await app?.close();
  await sql?.end();
});

const post = (url: string, payload: object, cookie = '', headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, payload, headers: { ...(cookie ? { cookie } : {}), ...headers } });
const me = async (res: Awaited<ReturnType<typeof post>>) => {
  const c = res.cookies.find((x) => x.name === 'staj_sid')!;
  return (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `staj_sid=${c.value}` } })).json().user;
};
/** Son e-postadaki bağlantının yolu ve anahtarı. */
const link = (msg = sent.at(-1)!) => {
  const [, path, token] = msg.text.match(new RegExp(`${ADRES}(/[a-z]+)#(\\S+)`))!;
  return { path, token };
};
/** Parola yenileme e-postası yanıttan sonra gönderilir. */
const mails = (n: number) => expect.poll(() => sent.length).toBe(n);
async function admin() {
  const a = await ensureAdmin(sql, { email: 'yonetici@ornek.com', fullName: 'Deneme Yöneticisi' });
  const { path } = await createPasswordLink(sql, a.id);
  const res = await post('/api/auth/password-link/use', { token: path.split('#')[1], password: PAROLA });
  return `staj_sid=${res.cookies.find((x) => x.name === 'staj_sid')!.value}`;
}

describe('öğrenci kaydı', () => {
  it('okul e-postasına giden bağlantıyla hesap açılır; rol her zaman öğrencidir', async () => {
    await start();
    expect((await post('/api/auth/register', { studentNo: ` ${NO} `, email: 'baska@ornek.com' })).json()).toEqual({ email: EPOSTA });
    expect(sent[0]).toMatchObject({ to: EPOSTA });
    // Bağlantıya tıklanmadan hesap yoktur
    expect(await sql`SELECT 1 FROM users WHERE student_no = ${NO}`).toHaveLength(0);

    const { path, token } = link();
    expect(path).toBe('/kayit');
    expect((await post('/api/auth/register/verify', { token })).json()).toEqual({ email: EPOSTA, studentNo: NO });
    const res = await post('/api/auth/register/complete', { token, fullName: ' Deniz Örnek ', password: PAROLA, role: 'komisyon', isAdmin: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(await me(res)).toMatchObject({ email: EPOSTA, fullName: 'Deniz Örnek', studentNo: NO, role: 'ogrenci', isAdmin: false });
    expect((await post('/api/auth/login', { email: EPOSTA, password: PAROLA })).statusCode).toBe(200);
  });

  it('yalnız bölümün öğrenci numarası kabul edilir: başka adrese e-posta gönderilemez', async () => {
    await start();
    for (const studentNo of ['', '12', 'ali@ornek.com', `${NO},x@ornek.com`, `${NO}\n1`, 'ayse.yilmaz', '202412345001', '203013709001']) {
      expect((await post('/api/auth/register', { studentNo })).statusCode, studentNo).toBe(400);
    }
    expect(sent).toHaveLength(0);
  });

  it('bağlantı bir kez kullanılır, süresi dolar; zayıf parola ve boş ad onu harcamaz', async () => {
    await start();
    await post('/api/auth/register', { studentNo: NO });
    const { token } = link();
    expect((await post('/api/auth/register/complete', { token, fullName: 'Deniz Örnek', password: NO })).statusCode).toBe(400);
    expect((await post('/api/auth/register/complete', { token, fullName: 'Deniz', password: PAROLA })).statusCode).toBe(400);
    const twice = await Promise.all([1, 2].map(() => post('/api/auth/register/complete', { token, fullName: 'Deniz Örnek', password: PAROLA })));
    expect(twice.map((r) => r.statusCode).sort()).toEqual([200, 410]);

    await post('/api/auth/register', { studentNo: '202413709912' });
    await sql`UPDATE registrations SET expires_at = now() - interval '1 minute'`;
    expect((await post('/api/auth/register/verify', { token: link().token })).statusCode).toBe(410);
    expect((await post('/api/auth/register/verify', { token: 'uydurma' })).statusCode).toBe(410);
  });

  it('yeniden istenen bağlantı öncekini bozmaz; biri kullanılınca diğeri düşer', async () => {
    await start();
    await post('/api/auth/register', { studentNo: NO });
    const ilk = link().token;
    await post('/api/auth/register', { studentNo: NO });
    const ikinci = link().token;
    expect((await post('/api/auth/register/complete', { token: ilk, fullName: 'Deniz Örnek', password: PAROLA })).statusCode).toBe(200);
    expect((await post('/api/auth/register/complete', { token: ikinci, fullName: 'Başka Biri', password: PAROLA })).statusCode).toBe(410);
  });

  it('kayıtlı numarada yanıt aynıdır; hesap sahibine parola bağlantısı, kapalı ya da başka e-postalı hesaba açıklama gider', async () => {
    await start();
    await sql`INSERT INTO users (email, full_name, role, student_no) VALUES (${EPOSTA}, 'Deniz Örnek', 'ogrenci', ${NO})`;
    const res = await post('/api/auth/register', { studentNo: NO });
    expect([res.statusCode, res.json()]).toEqual([200, { email: EPOSTA }]);
    expect(link().path).toBe('/parola');
    expect((await post('/api/auth/password-link', { token: link().token })).json()).toEqual({ email: EPOSTA, fullName: 'Deniz Örnek' });

    // Ayşe'nin numarası başka bir adresle kayıtlı
    expect((await post('/api/auth/register', { studentNo: '202113709001' })).json()).toEqual({ email: '202113709001@baun.edu.tr' });
    expect(sent.at(-1)!.text).not.toContain('#');
    expect(sent.at(-1)!.text).not.toContain(AYSE);

    await sql`UPDATE users SET active = false WHERE student_no = ${NO}`;
    await post('/api/auth/register', { studentNo: NO });
    expect(sent).toHaveLength(3);
    expect(sent.at(-1)!.text).not.toContain('#');
  });

  it('aynı numaraya saatte en çok 3 e-posta gider; gönderilemeyen e-posta söylenir', async () => {
    await start();
    for (let i = 0; i < 3; i++) expect((await post('/api/auth/register', { studentNo: NO })).statusCode).toBe(200);
    expect((await post('/api/auth/register', { studentNo: NO }, '', { 'x-forwarded-for': '203.0.113.7' })).statusCode).toBe(429);
    expect(sent).toHaveLength(3);
    broken = true;
    expect((await post('/api/auth/register', { studentNo: '202413709912' })).statusCode).toBe(502);
  });

  it('kampüs ağından (tek IP) kalabalık bir sınıf kaydolabilir', async () => {
    await start();
    const all = await Promise.all(Array.from({ length: 60 }, (_, i) => post('/api/auth/register', { studentNo: String(202413709500 + i) })));
    expect(all.every((r) => r.statusCode === 200)).toBe(true);
  });

  it('site adresi ayarlı değilse kapalıdır ve ekran bunu bilir', async () => {
    await start();
    expect((await app.inject('/api/auth/config')).json()).toEqual({ mode: 'password', email: true });
    await app.close();
    await sql.end();
    await start({ PUBLIC_URL: '' });
    expect((await app.inject('/api/auth/config')).json()).toEqual({ mode: 'password', email: false });
    expect((await post('/api/auth/register', { studentNo: NO })).statusCode).toBe(503);
    expect((await post('/api/auth/forgot', { email: AYSE })).statusCode).toBe(503);
  });
});

describe('parolamı unuttum', () => {
  it('kayıtlı e-postaya 1 saatlik bağlantı gider; kayıtsız ve kapalı hesapta yanıt aynı, e-posta yok', async () => {
    await start();
    await sql`UPDATE users SET active = false WHERE email = 'mehmet.kaya@ogr.balikesir.edu.tr'`;
    const yanit = [];
    for (const email of ['yok@ornek.com', 'mehmet.kaya@ogr.balikesir.edu.tr', ` ${AYSE.toUpperCase()} `]) {
      const r = await post('/api/auth/forgot', { email });
      yanit.push([r.statusCode, r.body]);
    }
    expect(new Set(yanit.map(String)).size).toBe(1);
    await mails(1);
    expect(sent[0]!.to).toBe(AYSE);
    const [l] = await sql`SELECT expires_at < now() + interval '61 minutes' AS kisa FROM password_links`;
    expect(l!.kisa).toBe(true);
    const res = await post('/api/auth/password-link/use', { token: link().token, password: PAROLA });
    expect((await me(res)).email).toBe(AYSE);
  });

  it('aynı adrese saatte en çok 3 istek; gönderim hatası yöneticinin gördüğü harekete yazılır', async () => {
    await start();
    broken = true;
    for (let i = 0; i < 3; i++) expect((await post('/api/auth/forgot', { email: AYSE })).statusCode).toBe(200);
    expect((await post('/api/auth/forgot', { email: AYSE })).statusCode).toBe(429);
    await expect.poll(async () => (await sql`SELECT 1 FROM account_events WHERE type = 'eposta_gonderilemedi'`).length).toBe(3);
  });
});

describe('davet', () => {
  const HOCA = { fullName: 'Yeni Hoca', email: 'yeni.hoca@ornek.com', role: 'komisyon' };

  it('hesap açılınca davet kendiliğinden gider; kişi parolasını belirleyip rolüyle girer', async () => {
    await start();
    const y = await admin();
    const res = await post('/api/admin/users', HOCA, y);
    expect(res.json().mail).toEqual({ status: 'gonderildi' });
    expect(sent[0]!.to).toBe(HOCA.email);
    expect(sent[0]!.text).toContain('Staj Komisyonu');
    expect(res.json().link.path).toBe(`/parola#${link().token}`);
    const giris = await post('/api/auth/password-link/use', { token: link().token, password: PAROLA });
    expect(await me(giris)).toMatchObject({ role: 'komisyon', isAdmin: false });
  });

  it('e-posta gitmezse hesap yine açılır, bağlantı panelde kalır; davet yeniden gönderilebilir', async () => {
    await start();
    const y = await admin();
    broken = true;
    const res = await post('/api/admin/users', HOCA, y);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ mail: { status: 'hata' }, link: { path: expect.stringMatching(/^\/parola#/) } });
    broken = false;
    const { id } = res.json();
    expect((await post(`/api/admin/users/${id}/invite`, {}, y)).json().mail).toEqual({ status: 'gonderildi' });
    expect(sent).toHaveLength(1);
    // Elle iletilecek bağlantı e-posta göndermez
    await post(`/api/admin/users/${id}/link`, {}, y);
    expect(sent).toHaveLength(1);
  });

  it('e-posta düzeltilince yanlış adrese giden bağlantı geçersizleşir', async () => {
    await start();
    const y = await admin();
    const { id } = (await post('/api/admin/users', HOCA, y)).json();
    const { token } = link();
    const put = (body: object) => app.inject({ method: 'PUT', url: `/api/admin/users/${id}`, headers: { cookie: y }, payload: { ...HOCA, ...body } });
    await put({ fullName: 'Yeni Hocam' });
    expect((await post('/api/auth/password-link', { token })).statusCode).toBe(200);
    await put({ email: 'dogru.hoca@ornek.com' });
    expect((await post('/api/auth/password-link', { token })).statusCode).toBe(410);
  });

  it('site adresi yoksa davet gönderilmez, panel elle iletmesini söyler', async () => {
    await start({ PUBLIC_URL: '' });
    const y = await admin();
    expect((await post('/api/admin/users', HOCA, y)).json().mail).toEqual({ status: 'kapali' });
    expect(sent).toHaveLength(0);
  });
});
