import type { Role } from '@baun-staj/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Sql } from './db.js';
import { forbidden, HttpError } from './lib/http.js';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  studentNo: string | null;
  department: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

const COOKIE = 'staj_sid';

export function requireUser(req: FastifyRequest, ...roles: Role[]): SessionUser {
  if (!req.user) throw new HttpError(401, 'Giriş yapmanız gerekiyor');
  if (roles.length && !roles.includes(req.user.role)) throw forbidden();
  return req.user;
}

export async function registerAuth(app: FastifyInstance, sql: Sql, cfg: Config): Promise<void> {
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (req) => {
    const raw = req.cookies[COOKIE];
    if (!raw) return;
    const unsigned = req.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return;
    const [row] = await sql<SessionUser[]>`
      SELECT id, email, full_name AS "fullName", role, student_no AS "studentNo", department
      FROM users WHERE id = ${unsigned.value}`;
    req.user = row ?? null;
  });

  const setSession = (reply: FastifyReply, userId: string) =>
    reply.setCookie(COOKIE, userId, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: cfg.NODE_ENV === 'production',
      signed: true,
      maxAge: 60 * 60 * 12,
    });

  app.get('/api/me', async (req) => ({ user: req.user }));

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/config', async () => ({ mode: cfg.AUTH_MODE }));

  if (cfg.AUTH_MODE === 'mock') {
    // Geliştirme girişi: okul hesabı (Microsoft Entra ID OIDC) bağlanana kadar.
    app.get('/api/auth/mock-users', async () =>
      sql`SELECT email, full_name AS "fullName", role FROM users ORDER BY role, full_name`,
    );
    app.post('/api/auth/mock-login', async (req, reply) => {
      const { email } = z.object({ email: z.string() }).parse(req.body);
      const [user] = await sql<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
      if (!user) throw new HttpError(404, 'Kullanıcı bulunamadı');
      setSession(reply, user.id);
      return { ok: true };
    });
  }
}
