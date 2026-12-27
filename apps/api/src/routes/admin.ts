import { ROLES, type Role } from '@baun-staj/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireAdmin } from '../auth.js';
import type { Sql } from '../db.js';
import { createPasswordLink, logAccount, uniqueAccount } from '../lib/accounts.js';
import { HttpError, notFound } from '../lib/http.js';
import { AccountMailer } from '../mail/account-mail.js';
import { unlink } from '../telegram/service.js';

const fields = {
  fullName: z.string().trim().min(3, 'Ad soyad girin').max(120),
  email: z.string().trim().toLowerCase().email('Geçerli bir e-posta girin').max(200),
  studentNo: z
    .string()
    .trim()
    .regex(/^\d{5,20}$/, 'Öğrenci numarası yalnız rakamlardan oluşmalı')
    .nullish()
    .or(z.literal('').transform(() => null)),
};

/** Yönetici paneli: özet, hesaplar ve bütün sistemdeki son işlemler. Yalnız is_admin hesabına açıktır. */
export async function adminRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql } = deps;
  const accountMail = new AccountMailer(deps.cfg, deps.mailer!);
  const params = z.object({ id: z.string().uuid() });

  const target = async (db: Sql, id: string) => {
    const [row] = await db<{ id: string; email: string; fullName: string; role: Role; isAdmin: boolean; active: boolean }[]>`
      SELECT id, email, full_name AS "fullName", role, is_admin AS "isAdmin", active FROM users WHERE id = ${id}`;
    if (!row) throw notFound('Kullanıcı');
    return row;
  };

  /** Yeni parola bağlantısı üretip kişiye e-postalar. Gönderilemezse bağlantı panelde kalır, yönetici elle iletir. */
  const invite = async (user: { id: string; email: string; fullName: string; role: Role }, by: { actorId: string; ip: string }) => {
    const link = await createPasswordLink(sql, user.id);
    if (!accountMail.ready) return { link, mail: { status: 'kapali' as const } };
    try {
      await accountMail.invite(user, link.path);
      await logAccount(sql, user.id, 'davet_gonderildi', by);
      return { link, mail: { status: 'gonderildi' as const } };
    } catch (err) {
      app.log.error({ err }, 'Davet e-postası gönderilemedi');
      await logAccount(sql, user.id, 'eposta_gonderilemedi', by);
      return { link, mail: { status: 'hata' as const } };
    }
  };

  app.get('/api/admin/overview', async (req) => {
    requireAdmin(req);
    const [applications, logbooks, [users], activity, accounts] = await Promise.all([
      sql`SELECT status, count(*)::int AS count FROM applications GROUP BY status`,
      sql`SELECT status, count(*)::int AS count FROM logbooks GROUP BY status`,
      sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE active AND password_hash IS NOT NULL)::int AS ready FROM users`,
      sql`
        SELECT e.id, e.type, e.created_at AS "createdAt", e.application_id AS "applicationId",
               a.form->>'fullName' AS "studentName", u.full_name AS "actorName"
        FROM application_events e JOIN applications a ON a.id = e.application_id LEFT JOIN users u ON u.id = e.actor_id
        ORDER BY e.created_at DESC LIMIT 30`,
      sql`
        SELECT e.id, e.type, e.ip, e.created_at AS "createdAt", u.full_name AS "userName",
               CASE WHEN e.actor_id <> e.user_id THEN x.full_name END AS "actorName"
        FROM account_events e JOIN users u ON u.id = e.user_id LEFT JOIN users x ON x.id = e.actor_id
        ORDER BY e.created_at DESC LIMIT 30`,
    ]);
    return { applications, logbooks, users, activity, accounts };
  });

  app.get('/api/admin/users', async (req) => {
    requireAdmin(req);
    return sql`
      SELECT u.id, u.email, u.full_name AS "fullName", u.role, u.is_admin AS "isAdmin", u.active, u.student_no AS "studentNo",
             u.password_hash IS NOT NULL AS "hasPassword", u.last_login_at AS "lastLoginAt",
             (SELECT l.expires_at FROM password_links l WHERE l.user_id = u.id AND l.expires_at > now()) AS "linkExpiresAt",
             (SELECT count(*)::int FROM applications a WHERE a.student_id = u.id) AS applications
      FROM users u ORDER BY u.is_admin DESC, u.active DESC, u.role, u.full_name`;
  });

  app.post('/api/admin/users', async (req, reply) => {
    const admin = requireAdmin(req);
    const b = z.object({ ...fields, role: z.enum(ROLES) }).parse(req.body);
    if (b.role === 'ogrenci' && !b.studentNo) throw new HttpError(400, 'Öğrenci için öğrenci numarası gerekli');
    const [row] = await uniqueAccount(
      () => sql<{ id: string }[]>`
        INSERT INTO users (email, full_name, role, student_no)
        VALUES (${b.email}, ${b.fullName}, ${b.role}, ${b.role === 'ogrenci' ? b.studentNo! : null}) RETURNING id`,
    );
    await logAccount(sql, row!.id, 'hesap_acildi', { actorId: admin.id, ip: req.ip });
    const sent = await invite({ ...b, id: row!.id }, { actorId: admin.id, ip: req.ip });
    return reply.code(201).send({ id: row!.id, ...sent });
  });

  // Rol sonradan değişmez: eski rolün kayıtları (başvuru, karar) yanlış kişiye bağlı görünürdü. Yanlış açılan hesap kapatılır.
  app.put('/api/admin/users/:id', async (req) => {
    const admin = requireAdmin(req);
    const { id } = params.parse(req.params);
    const b = z.object(fields).parse(req.body);
    const u = await target(sql, id);
    if (u.role === 'ogrenci' && !b.studentNo) throw new HttpError(400, 'Öğrenci için öğrenci numarası gerekli');
    await uniqueAccount(
      () => sql`
        UPDATE users SET email = ${b.email}, full_name = ${b.fullName}, student_no = ${u.role === 'ogrenci' ? b.studentNo! : null}
        WHERE id = ${id}`,
    );
    // Yanlış yazılan adrese giden bağlantı artık işe yaramasın
    if (b.email !== u.email.toLowerCase()) await sql`DELETE FROM password_links WHERE user_id = ${id}`;
    await logAccount(sql, id, 'hesap_duzenlendi', { actorId: admin.id, ip: req.ip });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/invite', async (req) => {
    const admin = requireAdmin(req);
    const { id } = params.parse(req.params);
    const u = await target(sql, id);
    if (!u.active) throw new HttpError(409, 'Kapalı hesaba davet gönderilemez; önce hesabı açın');
    return invite(u, { actorId: admin.id, ip: req.ip });
  });

  app.post('/api/admin/users/:id/link', async (req) => {
    const admin = requireAdmin(req);
    const { id } = params.parse(req.params);
    const u = await target(sql, id);
    if (!u.active) throw new HttpError(409, 'Kapalı hesap için bağlantı üretilemez; önce hesabı açın');
    const link = await createPasswordLink(sql, id);
    await logAccount(sql, id, 'baglanti_uretildi', { actorId: admin.id, ip: req.ip });
    return link;
  });

  app.post('/api/admin/users/:id/active', async (req) => {
    const admin = requireAdmin(req);
    const { id } = params.parse(req.params);
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const u = await target(sql, id);
    if (u.isAdmin) throw new HttpError(409, 'Yönetici hesabı kapatılamaz');
    if (u.active === active) return { ok: true };
    await sql.begin(async (tx) => {
      await tx`UPDATE users SET active = ${active} WHERE id = ${id}`;
      if (!active) {
        await tx`DELETE FROM sessions WHERE user_id = ${id}`;
        await tx`DELETE FROM password_links WHERE user_id = ${id}`;
        await tx`DELETE FROM telegram_link_codes WHERE user_id = ${id}`;
      }
    });
    // Kapalı hesaba Telegram'dan da bilgi gitmesin
    if (!active) await unlink(sql, { userId: id });
    await logAccount(sql, id, active ? 'hesap_yeniden_acildi' : 'hesap_kapatildi', { actorId: admin.id, ip: req.ip });
    return { ok: true };
  });
}
