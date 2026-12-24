import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { ApplicationStatus } from '@baun-staj/shared';
import type { Sql, Tx } from '../db.js';
import { HttpError, notFound } from './http.js';

/**
 * Başvurunun silinmesi ve geri çekilmesi. Komisyona hiç ulaşmamış başvuruyu öğrenci kalıcı siler; ulaşmış olanı
 * yalnız geri çeker (kayıt kalır). Komisyon her başvuruyu gerekçeyle kalıcı silebilir.
 */
const STUDENT_DELETABLE: ApplicationStatus[] = ['taslak', 'on_kontrolde', 'on_kontrol_hatasi', 'ai_geri_cevirdi'];
const CLOSED: ApplicationStatus[] = ['komisyon_reddetti', 'geri_cekildi'];

interface State {
  status: ApplicationStatus;
  submittedAt: Date | string | null;
  /** Staj bürosuna gönderim listesinde. */
  dispatched: boolean;
  /** Defteri ya da sicil fişi var. */
  closing: boolean;
}

/** Öğrenci başvurusunu kalıcı silemezse nedeni; silebilirse null. */
export function deleteBlock(s: State): string | null {
  if (s.submittedAt) return 'Komisyona ulaşmış başvuru silinemez; geri çekebilirsiniz';
  return STUDENT_DELETABLE.includes(s.status) ? null : 'Bu aşamada başvuru silinemez';
}

/** Öğrenci başvurusunu geri çekemezse nedeni; çekebilirse null. */
export function withdrawBlock(s: State): string | null {
  if (s.status === 'geri_cekildi') return 'Başvuru zaten geri çekildi';
  if (CLOSED.includes(s.status)) return 'Sonuçlanmış başvuru geri çekilemez';
  if (!s.submittedAt) return 'Komisyona ulaşmamış başvuru geri çekilmez; silebilirsiniz';
  if (s.dispatched) return 'Başvurunuz staj bürosuna iletildi; geri çekmek için staj komisyonuyla görüşün';
  if (s.closing) return 'Defteri ya da sicil fişi yüklenmiş staj geri çekilemez';
  return null;
}

export async function removalState(sql: Tx, id: string, lock = false): Promise<(State & { studentId: string; startDate: string }) | undefined> {
  // Önce satır kilitlenir, bağlı kayıtlara sonra bakılır: kilidi beklerken yapılan gönderim gözden kaçmasın
  if (lock) await sql`SELECT 1 FROM applications WHERE id = ${id} FOR UPDATE`;
  const [row] = await sql<(State & { studentId: string; startDate: string })[]>`
    SELECT a.status, a.submitted_at AS "submittedAt", a.student_id AS "studentId", a.start_date AS "startDate",
           EXISTS (SELECT 1 FROM bureau_dispatch_items i WHERE i.application_id = a.id) AS dispatched,
           EXISTS (SELECT 1 FROM logbooks l WHERE l.application_id = a.id)
             OR EXISTS (SELECT 1 FROM evaluation_forms e WHERE e.application_id = a.id) AS closing
    FROM applications a WHERE a.id = ${id}`;
  return row;
}

export async function withdrawApplication(sql: Sql, id: string, actorId: string, reason?: string): Promise<void> {
  await sql.begin(async (tx) => {
    const s = await removalState(tx, id, true);
    if (!s) throw notFound('Başvuru');
    const block = withdrawBlock(s);
    if (block) throw new HttpError(409, block);
    await tx`UPDATE applications SET status = 'geri_cekildi', check_started_at = NULL, updated_at = now() WHERE id = ${id}`;
    await tx`INSERT INTO application_events (application_id, actor_id, type, note) VALUES (${id}, ${actorId}, 'geri_cekildi', ${reason ?? null})`;
  });
}

type Log = (msg: string, err?: unknown) => void;

/** Öğrencinin kendi başvurusunu kalıcı silmesi. */
export async function deleteOwnApplication(sql: Sql, storageDir: string, id: string, log: Log): Promise<void> {
  await sql.begin(async (tx) => {
    const s = await removalState(tx, id, true);
    if (!s) throw notFound('Başvuru');
    const block = deleteBlock(s);
    if (block) throw new HttpError(409, block);
    await deleteRows(tx, id);
  });
  await removeFiles(applicationDirs(storageDir, id), log);
}

/**
 * Komisyonun kalıcı silmesi: başvuru, belgeler, defter, sicil fişi ve bildirimler gider; deletion_log'da kim, ne zaman,
 * neden kalır. Staj bürosu listesinde başka öğrenci de varsa gönderilmiş liste (Excel) resmî kayıt olarak saklanır.
 */
export async function deleteByCommission(
  sql: Sql,
  storageDir: string,
  id: string,
  by: { userId: string; reason: string },
  log: Log,
): Promise<{ studentId: string; keptDispatch: boolean }> {
  const files = applicationDirs(storageDir, id);
  const result = await sql.begin(async (tx) => {
    const s = await removalState(tx, id, true);
    if (!s) throw notFound('Başvuru');
    const [d] = await tx<{ id: string; status: string; emlPath: string | null }[]>`
      SELECT d.id, d.status, d.eml_path AS "emlPath" FROM bureau_dispatches d
      WHERE d.id = (SELECT dispatch_id FROM bureau_dispatch_items WHERE application_id = ${id}) FOR UPDATE`;
    let keptDispatch = false;
    if (d) {
      const [n] = await tx<{ others: number }[]>`
        SELECT count(*)::int AS others FROM bureau_dispatch_items WHERE dispatch_id = ${d.id} AND application_id <> ${id}`;
      if (d.status === 'hazirlaniyor') throw new HttpError(409, 'Başvuru şu an staj bürosuna gönderiliyor; birazdan yeniden deneyin');
      // Yeniden denenecek listenin Excel'inde bu öğrenci de var; silinirse büroya yine de giderdi
      if (d.status === 'hata' && n!.others) {
        throw new HttpError(409, 'Başvuru, henüz gönderilemeyen toplu bir listede. Önce o gönderimi yeniden deneyin, sonra silin');
      }
      await tx`DELETE FROM bureau_dispatch_items WHERE application_id = ${id}`;
      if (n!.others) keptDispatch = true;
      else {
        await tx`DELETE FROM bureau_dispatches WHERE id = ${d.id}`;
        await tx`DELETE FROM notifications WHERE link = ${`/gonderimler/${d.id}`}`;
        files.push(path.resolve(storageDir, 'dispatches', d.id));
        if (d.emlPath) files.push(d.emlPath);
      }
    }
    await tx`
      INSERT INTO deletion_log (application_id, student_id, start_date, status, reason, deleted_by)
      VALUES (${id}, ${s.studentId}, ${s.startDate}, ${s.status}, ${by.reason}, ${by.userId})`;
    await deleteRows(tx, id);
    return { studentId: s.studentId, keptDispatch };
  });
  await removeFiles(files, log);
  return result;
}

/** Komisyonun sildiği örnek başvuru her dağıtımda çalışan seed ile geri gelmesin. */
export async function wasDeleted(sql: Sql, studentId: string, startDates: string[]): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM deletion_log WHERE student_id = ${studentId} AND start_date IN ${sql(startDates)} LIMIT 1`;
  return rows.length > 0;
}

async function deleteRows(tx: Tx, id: string): Promise<void> {
  await tx`DELETE FROM notifications WHERE link = ${`/basvurular/${id}`}`;
  // Belge, geçmiş, ön kontrol, defter ve sicil fişi kayıtları ON DELETE CASCADE ile gider
  await tx`DELETE FROM applications WHERE id = ${id}`;
}

const applicationDirs = (storageDir: string, id: string) =>
  ['applications', 'logbooks', 'evaluation-forms'].map((d) => path.resolve(storageDir, d, id));

/** Kayıt silindikten sonra çağrılır; dosya silinemezse istek düşmez, günlüğe yazılır. */
async function removeFiles(paths: string[], log: Log): Promise<void> {
  for (const p of paths) {
    try {
      await rm(p, { recursive: true, force: true });
    } catch (err) {
      log(`Silinen başvurunun dosyaları kaldırılamadı: ${p}`, err);
    }
  }
}
