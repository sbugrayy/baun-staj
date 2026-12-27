import { checkPersonName, checkStudentNo, type Role, studentNoOf } from '@baun-staj/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from './app.js';
import { createPasswordLink, createRegistration, logAccount, RESET_LINK_HOURS, uniqueAccount } from './lib/accounts.js';
import { forbidden, HttpError } from './lib/http.js';
import { hashPassword, newToken, PASSWORD_MAX, passwordProblem, tokenHash, verifyPassword } from './lib/password.js';
import { AttemptLimiter } from './lib/rate-limit.js';
import { AccountMailer } from './mail/account-mail.js';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  /** Yönetici de 'komisyon'dur: komisyonun gördüğü ve yaptığı her şey ona açıktır. */
  role: Role;
  isAdmin: boolean;
  studentNo: string | null;
  department: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

const COOKIE = 'staj_sid';
const SESSION_HOURS = 12;
const WINDOW_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
const BAD_LOGIN = 'E-posta ya da parola hatalı';

export function requireUser(req: FastifyRequest, ...roles: Role[]): SessionUser {
  if (!req.user) throw new HttpError(401, 'Giriş yapmanız gerekiyor');
  if (roles.length && !roles.includes(req.user.role)) throw forbidden();
  return req.user;
}

/** Yönetici paneli: komisyon üyelerine de kapalıdır. */
export function requireAdmin(req: FastifyRequest): SessionUser {
  const user = requireUser(req);
  if (!user.isAdmin) throw forbidden();
  return user;
}

const password = z.string().min(1).max(PASSWORD_MAX);

export async function registerAuth(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const accountMail = new AccountMailer(cfg, deps.mailer!);
  const perAccount = new AttemptLimiter(8, WINDOW_MS);
  // Geniş: kampüste bütün bölüm aynı adresten çıkabilir
  const perIp = new AttemptLimiter(150, WINDOW_MS);
  // Adresten bağımsız: hesabın daha önce giriş yaptığı adresler buna sayılmaz, gerçek kullanıcı dışarıda kalmaz
  const perEmail = new AttemptLimiter(50, WINDOW_MS);

  // Herkese açık e-posta istekleri. IP sınırı geniş: kampüste bütün sınıf aynı adresten çıkar.
  const mailPerAddress = new AttemptLimiter(3, HOUR_MS);
  const mailPerIp = new AttemptLimiter(100, HOUR_MS);
  // Gmail günde ~500 e-posta gönderir; kayıt istekleri staj bürosu gönderiminin payını tüketmesin
  const mailPerDay = new AttemptLimiter(300, 24 * HOUR_MS);

  app.decorateRequest('user', null);

  app.addHook('onRequest', async (req) => {
    // Başka bir siteden (aynı sunucunun başka portu dahil) tarayıcı üzerinden veri değiştirtmeyi engeller.
    // SameSite çerez portları ayırt etmez; tarayıcılar GET dışı isteklere Origin ekler.
    const origin = req.headers.origin;
    if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
      if (!URL.canParse(origin) || new URL(origin).host !== req.host) throw new HttpError(403, 'İstek başka bir siteden geldi');
    }
    const token = req.cookies[COOKIE];
    if (!token) return;
    const [row] = await sql<SessionUser[]>`
      SELECT u.id, u.email, u.full_name AS "fullName", u.role, u.is_admin AS "isAdmin", u.student_no AS "studentNo", u.department
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now() AND u.active`;
    req.user = row ?? null;
  });

  const startSession = async (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    const token = newToken();
    await sql`DELETE FROM sessions WHERE expires_at <= now()`;
    await sql`DELETE FROM account_events WHERE created_at < now() - interval '90 days'`;
    // Aynı tarayıcıdaki önceki oturum açık kalmasın
    const old = req.cookies[COOKIE];
    if (old) await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash(old)}`;
    await sql`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (${tokenHash(token)}, ${userId}, now() + ${SESSION_HOURS} * interval '1 hour')`;
    await sql`UPDATE users SET last_login_at = now() WHERE id = ${userId}`;
    reply.setCookie(COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      // Ayar boşsa bağlantı HTTPS ise güvenli çerez (Caddy X-Forwarded-Proto gönderir)
      secure: cfg.COOKIE_SECURE ? cfg.COOKIE_SECURE === 'true' : req.protocol === 'https',
      maxAge: 60 * 60 * SESSION_HOURS,
    });
  };

  app.get('/api/me', async (req) => ({ user: req.user }));

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash(token)}`;
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/config', async () => ({ mode: cfg.AUTH_MODE, email: accountMail.ready }));

  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase().max(200), password }).parse(req.body);
    const account = `${req.ip}|${body.email}`;
    perIp.take(req.ip);
    perAccount.take(account);
    const [user] = await sql<{ id: string; hash: string | null; active: boolean; knownAddress: boolean }[]>`
      SELECT id, password_hash AS hash, active,
             EXISTS (SELECT 1 FROM account_events e WHERE e.user_id = users.id AND e.type IN ('giris', 'kayit_oldu', 'parola_belirlendi') AND e.ip = ${req.ip}) AS "knownAddress"
      FROM users WHERE lower(email) = ${body.email}`;
    if (!user?.knownAddress) perEmail.take(body.email);
    const ok = await verifyPassword(body.password, user?.hash ?? null);
    if (!user || !ok || !user.active) {
      if (user) await logAccount(sql, user.id, 'giris_basarisiz', { ip: req.ip });
      throw new HttpError(401, BAD_LOGIN);
    }
    perIp.release(req.ip);
    perAccount.reset(account);
    if (!user.knownAddress) perEmail.release(body.email);
    await startSession(req, reply, user.id);
    await logAccount(sql, user.id, 'giris', { ip: req.ip });
    return { ok: true };
  });

  const linkOwner = async (token: string) => {
    const [row] = await sql<{ id: string; email: string; fullName: string; studentNo: string | null }[]>`
      SELECT u.id, u.email, u.full_name AS "fullName", u.student_no AS "studentNo"
      FROM password_links l JOIN users u ON u.id = l.user_id
      WHERE l.token_hash = ${tokenHash(token)} AND l.expires_at > now() AND u.active`;
    if (!row) throw new HttpError(410, 'Bağlantı geçersiz, kullanılmış ya da süresi dolmuş. Giriş sayfasındaki "Parolamı unuttum" ile yenisini isteyin.');
    return row;
  };
  const token = z.string().min(1).max(200);

  // Bağlantıyı açan kişi hangi hesaba parola belirlediğini görsün
  app.post('/api/auth/password-link', async (req) => {
    const body = z.object({ token }).parse(req.body);
    perIp.take(req.ip);
    const { email, fullName } = await linkOwner(body.token);
    perIp.release(req.ip);
    return { email, fullName };
  });

  app.post('/api/auth/password-link/use', async (req, reply) => {
    const body = z.object({ token, password }).parse(req.body);
    perIp.take(req.ip);
    const user = await linkOwner(body.token);
    perIp.release(req.ip);
    const problem = passwordProblem(body.password, user);
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(body.password);
    await sql.begin(async (tx) => {
      // Silme koşullu: aynı bağlantı iki kez kullanılamaz
      const used = await tx`DELETE FROM password_links WHERE token_hash = ${tokenHash(body.token)} RETURNING user_id`;
      if (!used.length) throw new HttpError(410, 'Bağlantı daha önce kullanılmış');
      await tx`UPDATE users SET password_hash = ${hash}, password_set_at = now() WHERE id = ${user.id}`;
      await tx`DELETE FROM sessions WHERE user_id = ${user.id}`;
    });
    await logAccount(sql, user.id, 'parola_belirlendi', { ip: req.ip });
    await startSession(req, reply, user.id);
    return { ok: true };
  });

  /** Herkese açık uçlardan e-posta istenmeden önce: kapalıysa 503, sınır dolduysa 429. */
  const takeMail = (req: FastifyRequest, address: string) => {
    if (!accountMail.ready) throw new HttpError(503, 'E-posta gönderimi şu an kapalı; sistem yöneticisine başvurun');
    mailPerIp.take(req.ip);
    mailPerAddress.take(address);
  };

  const requireStudentNo = (no: string) => {
    const valid = checkStudentNo(no, deps.now().getFullYear());
    if (!valid.ok) throw new HttpError(400, `Öğrenci numarası geçerli değil: ${valid.reason}`);
  };

  // Öğrenci kaydı. Okul adresinde numara adresten alınır, yani doğrulanmıştır; başka adreste öğrenci son adımda beyan eder.
  app.post('/api/auth/register', async (req) => {
    const { email } = z.object({ email: z.string().trim().toLowerCase().email('Geçerli bir e-posta girin').max(200) }).parse(req.body);
    // Öğrenci olarak açılan hesabın rolü değişmez; hoca yanlışlıkla kaydolursa davet edilemezdi
    if (email.endsWith('@balikesir.edu.tr')) throw new HttpError(400, 'Akademisyen ve personel hesapları yönetici davetiyle açılır');
    const studentNo = studentNoOf(email);
    if (studentNo) requireStudentNo(studentNo);
    takeMail(req, email);
    mailPerDay.take('hepsi');
    const [user] = await sql<{ id: string; email: string; fullName: string; active: boolean }[]>`
      SELECT id, email, full_name AS "fullName", active FROM users WHERE student_no = ${studentNo} OR lower(email) = ${email}
      ORDER BY lower(email) = ${email} DESC LIMIT 1`;
    try {
      // Yanıt her durumda aynıdır; adresin kayıtlı olduğunu yalnız e-postanın sahibi öğrenir
      if (!user) await accountMail.registration(email, (await createRegistration(sql, email, studentNo)).path);
      else if (user.active && user.email.toLowerCase() === email) await accountMail.reset(user, (await createPasswordLink(sql, user.id, RESET_LINK_HOURS)).path);
      else await accountMail.registrationRefused(email);
    } catch (err) {
      req.log.error({ err }, 'Kayıt e-postası gönderilemedi');
      mailPerAddress.release(email);
      throw new HttpError(502, 'E-posta gönderilemedi. Biraz sonra yeniden deneyin.');
    }
    return { email };
  });

  const registrant = async (t: string) => {
    const [row] = await sql<{ email: string; studentNo: string | null }[]>`
      SELECT email, student_no AS "studentNo" FROM registrations WHERE token_hash = ${tokenHash(t)} AND expires_at > now()`;
    if (!row) throw new HttpError(410, 'Kayıt bağlantısı geçersiz, kullanılmış ya da süresi dolmuş. Giriş sayfasından yeniden kaydolun.');
    return row;
  };

  app.post('/api/auth/register/verify', async (req) => {
    const body = z.object({ token }).parse(req.body);
    perIp.take(req.ip);
    const found = await registrant(body.token);
    perIp.release(req.ip);
    return found;
  });

  app.post('/api/auth/register/complete', async (req, reply) => {
    const body = z.object({ token, password, fullName: z.string().trim().max(120), studentNo: z.string().trim().max(20).nullish() }).parse(req.body);
    perIp.take(req.ip);
    const { email, studentNo: verifiedNo } = await registrant(body.token);
    perIp.release(req.ip);
    const studentNo = verifiedNo ?? body.studentNo ?? '';
    requireStudentNo(studentNo);
    const name = checkPersonName(body.fullName);
    if (!name.ok) throw new HttpError(400, `Ad soyad geçerli değil: ${name.reason}`);
    const problem = passwordProblem(body.password, { email, studentNo });
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(body.password);
    const id = await uniqueAccount(() =>
      sql.begin(async (tx) => {
        const used = await tx`DELETE FROM registrations WHERE token_hash = ${tokenHash(body.token)} RETURNING 1`;
        if (!used.length) throw new HttpError(410, 'Bağlantı daha önce kullanılmış');
        await tx`DELETE FROM registrations WHERE email = ${email}`;
        const [row] = await tx<{ id: string }[]>`
          INSERT INTO users (email, full_name, role, student_no, password_hash, password_set_at)
          VALUES (${email}, ${body.fullName.replace(/\s+/g, ' ')}, 'ogrenci', ${studentNo}, ${hash}, now()) RETURNING id`;
        return row!.id;
      }),
    );
    await logAccount(sql, id, 'kayit_oldu', { ip: req.ip });
    await startSession(req, reply, id);
    return { ok: true };
  });

  app.post('/api/auth/forgot', async (req) => {
    const { email } = z.object({ email: z.string().trim().toLowerCase().email('Geçerli bir e-posta girin').max(200) }).parse(req.body);
    takeMail(req, email);
    // Yanıt beklemeden döner: ne içeriği ne süresi e-postanın kayıtlı olup olmadığını belli eder
    const send = async () => {
      const [user] = await sql<{ id: string; email: string; fullName: string }[]>`
        SELECT id, email, full_name AS "fullName" FROM users WHERE lower(email) = ${email} AND active`;
      if (!user) return;
      try {
        mailPerDay.take('hepsi');
        await accountMail.reset(user, (await createPasswordLink(sql, user.id, RESET_LINK_HOURS)).path);
        await logAccount(sql, user.id, 'parola_yenileme_istendi', { ip: req.ip });
      } catch (err) {
        req.log.error({ err }, 'Parola e-postası gönderilemedi');
        await logAccount(sql, user.id, 'eposta_gonderilemedi', { ip: req.ip });
      }
    };
    void send().catch((err) => req.log.error({ err }, 'Parola yenileme isteği işlenemedi'));
    return { ok: true };
  });

  app.post('/api/auth/password', async (req, reply) => {
    const user = requireUser(req);
    const body = z.object({ current: password, next: password }).parse(req.body);
    const key = `parola|${user.id}`;
    perAccount.take(key);
    const [row] = await sql<{ hash: string | null }[]>`SELECT password_hash AS hash FROM users WHERE id = ${user.id}`;
    if (!(await verifyPassword(body.current, row?.hash ?? null))) throw new HttpError(400, 'Şu anki parolanız hatalı');
    perAccount.reset(key);
    const problem = passwordProblem(body.next, user);
    if (problem) throw new HttpError(400, problem);
    const hash = await hashPassword(body.next);
    await sql.begin(async (tx) => {
      await tx`UPDATE users SET password_hash = ${hash}, password_set_at = now() WHERE id = ${user.id}`;
      // Diğer cihazlardaki oturumlar ve bekleyen parola bağlantısı kapanır
      await tx`DELETE FROM sessions WHERE user_id = ${user.id}`;
      await tx`DELETE FROM password_links WHERE user_id = ${user.id}`;
    });
    await logAccount(sql, user.id, 'parola_degistirildi', { ip: req.ip });
    await startSession(req, reply, user.id);
    return { ok: true };
  });

  if (cfg.AUTH_MODE === 'mock') {
    // Yalnız geliştirme ve test: parolasız, kullanıcı seçerek giriş. loadConfig üretimde bu kipi reddeder.
    app.get('/api/auth/mock-users', async () =>
      sql`SELECT email, full_name AS "fullName", role, is_admin AS "isAdmin" FROM users WHERE active ORDER BY role, full_name`,
    );
    app.post('/api/auth/mock-login', async (req, reply) => {
      const { email } = z.object({ email: z.string() }).parse(req.body);
      const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email} AND active`;
      if (!user) throw new HttpError(404, 'Kullanıcı bulunamadı');
      await startSession(req, reply, user.id);
      return { ok: true };
    });
  }
}
