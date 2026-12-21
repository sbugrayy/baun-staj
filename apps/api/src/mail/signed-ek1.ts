import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ApplicationForm } from '@baun-staj/shared';
import type { Config } from '../config.js';
import type { Sql } from '../db.js';
import { sniffMime } from '../lib/documents.js';
import { HttpError } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { fileSafe } from './bureau.js';
import type { Mailer } from './mailer.js';

export interface SignedEk1Deps {
  sql: Sql;
  cfg: Config;
  mailer: Mailer;
  now: () => Date;
  log?: (msg: string, err?: unknown) => void;
}

const SIGNED_EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' };

export interface SignedEk1Result {
  ok: true;
  mimeType: string;
  sizeBytes: number;
  mail: { status: 'gonderildi' | 'kaydedildi' | 'hata'; error?: string };
}

/**
 * Staj bürosunun ya da komisyonun yüklediği imzalı EK-1/EK-1A'yı kaydeder;
 * öğrenciye bildirim ve ekli e-posta gönderir. E-posta hatası yüklemeyi bozmaz.
 */
export async function uploadSignedEk1(
  deps: SignedEk1Deps,
  input: { applicationId: string; actorId: string; buf: Buffer; filename: string },
): Promise<SignedEk1Result> {
  const { sql, cfg, mailer } = deps;
  const { applicationId, actorId, buf } = input;

  const [app] = await sql<{ studentId: string; studentName: string; studentEmail: string; status: string; form: ApplicationForm }[]>`
    SELECT a.student_id AS "studentId", u.full_name AS "studentName", u.email AS "studentEmail", a.status, a.form
    FROM applications a JOIN users u ON u.id = a.student_id WHERE a.id = ${applicationId}`;
  if (!app) throw new HttpError(404, 'Başvuru bulunamadı');

  const [sent] = await sql<{ id: string }[]>`
    SELECT i.application_id AS id FROM bureau_dispatch_items i
    JOIN bureau_dispatches d ON d.id = i.dispatch_id
    WHERE i.application_id = ${applicationId} AND d.status IN ('gonderildi', 'kaydedildi')`;
  if (app.status !== 'komisyon_onayladi' || !sent) {
    throw new HttpError(409, 'İmzalı EK-1 yalnız staj bürosuna iletilmiş onaylı başvuruya yüklenebilir');
  }

  const mime = sniffMime(buf);
  if (mime !== 'application/pdf' && mime !== 'image/png' && mime !== 'image/jpeg') {
    throw new HttpError(415, 'İmzalı EK-1 PDF, PNG ya da JPEG olmalı');
  }
  const ext = SIGNED_EXT[mime]!;

  const dir = path.resolve(cfg.STORAGE_DIR, 'applications', applicationId);
  await mkdir(dir, { recursive: true });
  const storagePath = path.join(dir, `ek1_imzali-${randomUUID()}.${ext}`);
  await writeFile(storagePath, buf);
  const originalName = path.basename(input.filename || `ek1_imzali.${ext}`).slice(0, 200);

  const [old] = await sql<{ storagePath: string }[]>`
    SELECT storage_path AS "storagePath" FROM application_documents WHERE application_id = ${applicationId} AND kind = 'ek1_imzali'`;
  const uploadedAt = deps.now();
  await sql`
    INSERT INTO application_documents (application_id, kind, original_name, mime_type, size_bytes, storage_path, uploaded_at)
    VALUES (${applicationId}, 'ek1_imzali', ${originalName}, ${mime}, ${buf.length}, ${storagePath}, ${uploadedAt})
    ON CONFLICT (application_id, kind) DO UPDATE SET original_name = EXCLUDED.original_name,
      mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path,
      uploaded_at = EXCLUDED.uploaded_at`;
  if (old && old.storagePath !== storagePath) await rm(old.storagePath, { force: true });
  await sql`
    INSERT INTO application_events (application_id, actor_id, type, note)
    VALUES (${applicationId}, ${actorId}, 'imzali_ek1_yuklendi', NULL)`;

  const form = app.form;
  const label = form.internshipType === 'yaz' ? 'EK-1' : 'EK-1A';
  await notify(
    sql,
    app.studentId,
    'İmzalı EK-1 formunuz hazır',
    `Staj bürosunun imzaladığı ${label} formunuz yüklendi. Başvuru sayfanızdan indirip işyerinize teslim edebilirsiniz.`,
    `/basvurular/${applicationId}`,
  );

  let mail: SignedEk1Result['mail'];
  try {
    const r = await mailer.send({
      to: app.studentEmail,
      subject: `İmzalı ${label} formunuz — Staj-${form.internshipNo}`,
      text: [
        `Sayın ${app.studentName},`,
        '',
        `Staj-${form.internshipNo} için staj bürosunun imzaladığı ${label} formunuz ektedir.`,
        'Formu çıktı alıp işyerinize teslim ediniz.',
        '',
        'Bu e-posta BAÜ Staj Sistemi tarafından gönderilmiştir.',
      ].join('\n'),
      attachments: [
        {
          filename: `${form.studentNo}_${fileSafe(form.fullName)}_${label}_imzali.${ext}`,
          path: storagePath,
          contentType: mime,
        },
      ],
    });
    await sql`
      INSERT INTO application_events (application_id, actor_id, type, note)
      VALUES (${applicationId}, ${actorId}, 'imzali_ek1_epostasi', ${r.transport === 'smtp' ? 'gönderildi' : 'SMTP yok, dosyaya kaydedildi'})`;
    mail = { status: r.transport === 'smtp' ? 'gonderildi' : 'kaydedildi' };
  } catch (err) {
    deps.log?.('İmzalı EK-1 e-postası gönderilemedi', err);
    const msg = err instanceof Error ? err.message : String(err);
    await sql`
      INSERT INTO application_events (application_id, actor_id, type, note)
      VALUES (${applicationId}, ${actorId}, 'imzali_ek1_epostasi', ${`hata: ${msg.slice(0, 300)}`})`;
    mail = { status: 'hata', error: msg.slice(0, 300) };
  }

  return { ok: true, mimeType: mime, sizeBytes: buf.length, mail };
}
