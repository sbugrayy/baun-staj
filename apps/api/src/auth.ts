import type { Role } from '@baun-staj/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Sql } from './db.js';
import { logAccount } from './lib/accounts.js';
import { forbidden, HttpError } from './lib/http.js';
import { hashPassword, newToken, PASSWORD_MAX, passwordProblem, tokenHash, verifyPassword } from './lib/password.js';
import { AttemptLimiter } from './lib/rate-limit.js';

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

export async function registerAuth(app: FastifyInstance, sql: Sql, cfg: Config): Promise<void> {
  const perAccount = new AttemptLimiter(8, WINDOW_MS);
  // Geniş: kampüste bütün bölüm aynı adresten çıkabilir
  const perIp = new AttemptLimiter(150, WINDOW_MS);
  // Adresten bağımsız: hesabın daha önce giriş yaptığı adresler buna sayılmaz, gerçek kullanıcı dışarıda kalmaz
  const perEmail = new AttemptLimiter(50, WINDOW_MS);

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

  app.get('/api/auth/config', async () => ({ mode: cfg.AUTH_MODE }));

  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase().max(200), password }).parse(req.body);
    const account = `${req.ip}|${body.email}`;
    perIp.take(req.ip);
    perAccount.take(account);
    const [user] = await sql<{ id: string; hash: string | null; active: boolean; knownAddress: boolean }[]>`
      SELECT id, password_hash AS hash, active,
             EXISTS (SELECT 1 FROM account_events e WHERE e.user_id = users.id AND e.type = 'giris' AND e.ip = ${req.ip}) AS "knownAddress"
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
    if (!row) throw new HttpError(410, 'Bağlantı geçersiz, kullanılmış ya da süresi dolmuş. Yöneticiden yeni bağlantı isteyin.');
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
