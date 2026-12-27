import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type ApplicationForm, toIso, trDate } from '@baun-staj/shared';
import type { Config } from '../config.js';
import type { Sql } from '../db.js';
import { fileExists } from '../lib/files.js';
import { HttpError } from '../lib/http.js';
import { notify, notifyRole } from '../lib/notify.js';
import { buildBureauWorkbook, bureauRow, ek3Mismatches, type Ek3Row, rowFromUploadedEk3, type SummaryRow } from './ek3.js';
import type { MailAttachment, Mailer } from './mailer.js';

export interface BureauDeps {
  sql: Sql;
  cfg: Config;
  mailer: Mailer;
  now: () => Date;
  log?: (msg: string, err?: unknown) => void;
}

export interface PendingApplication {
  id: string;
  form: ApplicationForm;
  studentId: string;
  studentName: string;
  studentNo: string | null;
  department: string;
  insisted: boolean;
  approvedAt: string | null;
  ek1Kind: 'ek1' | 'ek1a' | null;
  ek1Path: string | null;
  ek1Mime: string | null;
  ek3Path: string | null;
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' };

/** Dosya adında Türkçe karakterleri sadeleştirir: "Ayşe Yılmaz" → "Ayse_Yilmaz". */
export function fileSafe(s: string): string {
  const map: Record<string, string> = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };
  return s
    .replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => map[c]!)
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/** Staj bürosu adresi: ortam değişkeni, yoksa ayarlar tablosu. Başka adrese mail gönderilmez. */
export async function bureauRecipient(sql: Sql, cfg: Config): Promise<string> {
  if (cfg.STAJ_BUROSU_EMAIL) return cfg.STAJ_BUROSU_EMAIL;
  const [row] = await sql<{ value: unknown }[]>`SELECT value FROM settings WHERE key = 'staj_burosu_email'`;
  if (typeof row?.value === 'string' && row.value.includes('@')) return row.value;
  throw new HttpError(409, 'Staj bürosu e-posta adresi ayarlanmamış (STAJ_BUROSU_EMAIL)');
}

/** Komisyonun onayladığı ve henüz staj bürosuna iletilmemiş başvurular. */
export async function listPending(sql: Sql, ids?: string[]): Promise<PendingApplication[]> {
  return sql<PendingApplication[]>`
    SELECT a.id, a.form, a.student_id AS "studentId", u.full_name AS "studentName", u.student_no AS "studentNo",
           u.department, a.insist_reason IS NOT NULL AS insisted,
           (SELECT max(e.created_at) FROM application_events e WHERE e.application_id = a.id AND e.type = 'komisyon_onayla') AS "approvedAt",
           ek1.kind AS "ek1Kind", ek1.storage_path AS "ek1Path", ek1.mime_type AS "ek1Mime",
           ek3.storage_path AS "ek3Path"
    FROM applications a
    JOIN users u ON u.id = a.student_id
    LEFT JOIN LATERAL (
      SELECT kind, storage_path, mime_type FROM application_documents d
      WHERE d.application_id = a.id AND d.kind = CASE WHEN a.internship_type = 'yaz' THEN 'ek1' ELSE 'ek1a' END
    ) ek1 ON true
    LEFT JOIN application_documents ek3 ON ek3.application_id = a.id AND ek3.kind = 'ek3'
    WHERE a.status = 'komisyon_onayladi'
      AND NOT EXISTS (SELECT 1 FROM bureau_dispatch_items i WHERE i.application_id = a.id)
      ${ids ? sql`AND a.id IN ${sql(ids)}` : sql``}
    ORDER BY a.start_date, u.student_no`;
}

interface Built {
  rows: Ek3Row[];
  summary: SummaryRow[];
  attachments: MailAttachment[];
  items: { applicationId: string; rowNo: number; ek3Source: 'xlsx' | 'form'; ek1Kind: 'ek1' | 'ek1a' | null }[];
}

async function build(apps: PendingApplication[]): Promise<Built> {
  const out: Built = { rows: [], summary: [], attachments: [], items: [] };
  for (const [i, a] of apps.entries()) {
    const rowNo = i + 1;
    const fromXlsx = a.ek3Path ? await rowFromUploadedEk3(a.ek3Path, a.form) : null;
    out.rows.push(bureauRow(a.form, a.department, fromXlsx));
    const differs = fromXlsx ? ek3Mismatches(fromXlsx, a.form) : [];
    const label = a.ek1Kind === 'ek1a' ? 'EK-1A' : 'EK-1';
    const ek1File = a.ek1Path ? `${String(rowNo).padStart(2, '0')}_${a.form.studentNo}_${fileSafe(a.form.fullName)}_${label}.${EXT[a.ek1Mime ?? ''] ?? 'pdf'}` : '';
    if (a.ek1Path) out.attachments.push({ filename: ek1File, path: a.ek1Path, contentType: a.ek1Mime ?? undefined });
    out.summary.push({
      rowNo,
      studentNo: a.form.studentNo,
      fullName: a.form.fullName,
      internship: `Staj-${a.form.internshipNo}`,
      type: a.form.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi',
      ek1File,
      ek3Source: fromXlsx ? 'xlsx' : 'form',
      note: [a.insisted ? 'AI ön kontrol bulgusuna rağmen komisyon onayladı' : '', a.form.isPaid ? 'Ücretli staj' : '', a.form.isAbroad ? 'Yurt dışı' : '', differs.length ? `Öğrencinin EK-3'ünde farklı yazılmış, onaylanan form kullanıldı: ${differs.join(', ')}` : '']
        .filter(Boolean)
        .join('; '),
    });
    out.items.push({ applicationId: a.id, rowNo, ek3Source: fromXlsx ? 'xlsx' : 'form', ek1Kind: a.ek1Kind });
  }
  return out;
}

function mailBody(apps: PendingApplication[], summary: SummaryRow[], department: string): string {
  const lines = apps.map((a, i) => {
    const f = a.form;
    return `${i + 1}. ${f.fullName} (${f.studentNo}) — Staj-${f.internshipNo}, ${trDate(f.startDate)}–${trDate(f.endDate)}, ${f.declaredDays} iş günü, ${f.companyName}`;
  });
  const fromForm = summary.filter((s) => s.ek3Source === 'form').length;
  return [
    'Sayın Staj Bürosu,',
    '',
    `${department} Bölüm Staj Komisyonu tarafından onaylanan ${apps.length} öğrencinin zorunlu staj bilgileri ektedir.`,
    'SGK işe giriş işlemleri için gereğini rica ederiz.',
    '',
    'Ekler:',
    '- EK-3 Staj ve Staj Ücretlerine İşsizlik Fonu Katkı Listesi (tek Excel dosyası, tüm öğrenciler)',
    `- Onaylı EK-1 / EK-1A Zorunlu Staj Kabul Formları (${summary.filter((s) => s.ek1File).length} dosya, dosya adları Excel'deki sıra numarasıyla başlar)`,
    '',
    'Öğrenciler:',
    ...lines,
    ...(fromForm
      ? ['', `Not: ${fromForm} öğrencinin EK-3 satırı yüklediği Excel okunamadığı için başvuru formundan dolduruldu; işletme sütunları için ekteki EK-1'e bakınız.`]
      : []),
    '',
    'Bu e-posta BAÜ Staj Sistemi tarafından komisyon üyesinin onayıyla gönderilmiştir.',
  ].join('\n');
}

async function attachmentsSize(atts: MailAttachment[]): Promise<number> {
  let total = 0;
  for (const a of atts) total += a.content ? a.content.length : a.path ? (await stat(a.path)).size : 0;
  return total;
}

/** Seçilen (ya da bekleyen tüm) onaylı başvuruları tek e-postayla staj bürosuna gönderir. */
export async function createDispatch(deps: BureauDeps, userId: string, ids?: string[]) {
  const { sql, cfg } = deps;
  const recipient = await bureauRecipient(sql, cfg);
  const apps = await listPending(sql, ids);
  if (ids && apps.length !== new Set(ids).size) {
    throw new HttpError(409, 'Seçilen başvurulardan bazıları onaylı değil ya da zaten staj bürosuna iletildi');
  }
  if (!apps.length) throw new HttpError(409, 'Staj bürosuna gönderilecek onaylı başvuru yok');
  const missing = apps.filter((a) => !a.ek1Path);
  if (missing.length) {
    throw new HttpError(409, `Onaylı EK-1/EK-1A dosyası olmayan başvuru var: ${missing.map((m) => m.form.fullName).join(', ')}`);
  }
  // Kaydı olup diskte bulunmayan EK-1 eki gönderimi 500 ile düşürüyordu; komisyona kimin dosyası olduğunu söyle
  const lost: string[] = [];
  for (const a of apps) if (!(await fileExists(a.ek1Path!))) lost.push(a.form.fullName);
  if (lost.length) {
    throw new HttpError(
      409,
      `EK-1/EK-1A dosyası sunucuda bulunamayan başvuru var: ${lost.join(', ')}. Bu başvuruları seçimden çıkarıp gönderin; dosyanın yeniden yüklenmesi gerekiyor.`,
    );
  }

  const department = apps[0]!.department;
  const today = toIso(deps.now());
  const built = await build(apps);
  const xlsx = await buildBureauWorkbook(built.rows, built.summary, { department, date: trDate(today) });
  const excelName = `EK-3_Staj_Listesi_${fileSafe(department)}_${today}.xlsx`;
  const attachments: MailAttachment[] = [
    { filename: excelName, content: xlsx, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    ...built.attachments,
  ];
  const size = await attachmentsSize(attachments);
  if (size > cfg.MAIL_MAX_ATTACHMENT_MB * 1024 * 1024) {
    throw new HttpError(413, `Ekler toplam ${(size / 1024 / 1024).toFixed(1)} MB; sınır ${cfg.MAIL_MAX_ATTACHMENT_MB} MB. Daha az başvuru seçip birkaç gönderim yapın.`);
  }

  const subject = `${department} — Zorunlu staj listesi ve onaylı EK-1 formları (${apps.length} öğrenci, ${trDate(today)})`;
  const body = mailBody(apps, built.summary, department);

  const dispatchId = await sql.begin(async (tx) => {
    // Liste hazırlanırken öğrenci geri çekmiş ya da komisyon silmiş olabilir
    const still = await tx`
      SELECT id FROM applications WHERE id IN ${tx(built.items.map((i) => i.applicationId))} AND status = 'komisyon_onayladi' ORDER BY id FOR UPDATE`;
    if (still.length !== built.items.length) throw new HttpError(409, 'Seçilen başvurulardan biri az önce geri çekildi ya da silindi; listeyi yenileyin');
    const [d] = await tx<{ id: string }[]>`
      INSERT INTO bureau_dispatches (created_by, recipient, cc, subject, body)
      VALUES (${userId}, ${recipient}, ${cfg.STAJ_BUROSU_CC ?? null}, ${subject}, ${body}) RETURNING id`;
    for (const it of built.items) {
      await tx`
        INSERT INTO bureau_dispatch_items (dispatch_id, application_id, row_no, ek3_source, ek1_kind)
        VALUES (${d!.id}, ${it.applicationId}, ${it.rowNo}, ${it.ek3Source}, ${it.ek1Kind})`;
    }
    return d!.id;
  }).catch((err: { code?: string }) => {
    // Aynı anda iki komisyon üyesi gönderirse benzersizlik kısıtı ikinciyi durdurur
    if (err.code === '23505') throw new HttpError(409, 'Bu başvurular az önce başka bir gönderimle iletildi');
    throw err;
  });

  const dir = path.resolve(cfg.STORAGE_DIR, 'dispatches', dispatchId);
  await mkdir(dir, { recursive: true });
  const excelPath = path.join(dir, excelName);
  await writeFile(excelPath, xlsx);
  await sql`UPDATE bureau_dispatches SET excel_path = ${excelPath} WHERE id = ${dispatchId}`;

  return send(deps, dispatchId, userId, attachments);
}

/**
 * Sunucu gönderim sürerken kapandıysa kayıt 'hazirlaniyor' kalır: ne yeniden denenebilir ne de başvurular bekleyenlere
 * döner. Açılışta çağrılır. Excel'i yazılmamış gönderimin e-postası kesin çıkmamıştır, kaydı silinip başvurular
 * bekleyenlere döner; diğerinde e-posta gitmiş olabilir, kararı komisyon verir.
 */
export async function recoverDispatches(sql: Sql): Promise<void> {
  await sql`DELETE FROM bureau_dispatches WHERE status = 'hazirlaniyor' AND excel_path IS NULL`;
  const rows = await sql<{ id: string }[]>`
    UPDATE bureau_dispatches SET status = 'hata',
      error = 'Sunucu gönderim sırasında yeniden başladı; e-posta gitmiş olabilir. Yeniden denemeden önce staj bürosuna sorun.'
    WHERE status = 'hazirlaniyor' RETURNING id`;
  for (const r of rows) {
    await notifyRole(sql, 'komisyon', 'Staj bürosu gönderimi yarıda kaldı', 'E-postanın gidip gitmediği bilinmiyor; gönderim sayfasını kontrol edin.', `/gonderimler/${r.id}`);
  }
}

/** Hata alan gönderimi aynı Excel ve güncel EK-1 dosyalarıyla yeniden dener. */
export async function retryDispatch(deps: BureauDeps, dispatchId: string, userId: string) {
  const { sql } = deps;
  const [d] = await sql<{ status: string; excelPath: string | null }[]>`
    SELECT status, excel_path AS "excelPath" FROM bureau_dispatches WHERE id = ${dispatchId}`;
  if (!d) throw new HttpError(404, 'Gönderim bulunamadı');
  if (d.status !== 'hata') throw new HttpError(409, 'Yalnızca hata alan gönderim yeniden denenebilir');
  if (!d.excelPath) throw new HttpError(409, 'Gönderimin Excel dosyası bulunamadı');
  // Çift tıklama ya da iki üye aynı listeyi iki kez göndermesin
  const claimed = await sql`UPDATE bureau_dispatches SET status = 'hazirlaniyor' WHERE id = ${dispatchId} AND status = 'hata' RETURNING id`;
  if (!claimed.length) throw new HttpError(409, 'Gönderim az önce yeniden denendi');
  const items = await sql<{ rowNo: number; fullName: string; studentNo: string; kind: string; path: string; mime: string }[]>`
    SELECT i.row_no AS "rowNo", a.form->>'fullName' AS "fullName", a.form->>'studentNo' AS "studentNo",
           d.kind, d.storage_path AS path, d.mime_type AS mime
    FROM bureau_dispatch_items i
    JOIN applications a ON a.id = i.application_id
    JOIN application_documents d ON d.application_id = i.application_id AND d.kind = i.ek1_kind
    WHERE i.dispatch_id = ${dispatchId} ORDER BY i.row_no`;
  const attachments: MailAttachment[] = [
    { filename: path.basename(d.excelPath), path: d.excelPath },
    ...items.map((it) => ({
      filename: `${String(it.rowNo).padStart(2, '0')}_${it.studentNo}_${fileSafe(it.fullName)}_${it.kind === 'ek1a' ? 'EK-1A' : 'EK-1'}.${EXT[it.mime] ?? 'pdf'}`,
      path: it.path,
      contentType: it.mime,
    })),
  ];
  return send(deps, dispatchId, userId, attachments);
}

async function send(deps: BureauDeps, dispatchId: string, userId: string, attachments: MailAttachment[]) {
  const { sql, mailer } = deps;
  const [d] = await sql<{ recipient: string; cc: string | null; subject: string; body: string }[]>`
    UPDATE bureau_dispatches SET attempts = attempts + 1 WHERE id = ${dispatchId}
    RETURNING recipient, cc, subject, body`;
  try {
    const r = await mailer.send({ to: d!.recipient, cc: d!.cc ?? undefined, subject: d!.subject, text: d!.body, attachments });
    const status = r.transport === 'smtp' ? 'gonderildi' : 'kaydedildi';
    await sql`
      UPDATE bureau_dispatches SET status = ${status}, transport = ${r.transport}, message_id = ${r.messageId},
        eml_path = ${r.emlPath ?? null}, error = NULL, sent_at = now()
      WHERE id = ${dispatchId}`;
    await afterSent(sql, dispatchId, userId);
    return getDispatch(sql, dispatchId);
  } catch (err) {
    deps.log?.('Staj bürosu e-postası gönderilemedi', err);
    const msg = err instanceof Error ? err.message : String(err);
    await sql`UPDATE bureau_dispatches SET status = 'hata', error = ${msg.slice(0, 1000)} WHERE id = ${dispatchId}`;
    await notifyRole(sql, 'komisyon', 'Staj bürosu e-postası gönderilemedi', msg.slice(0, 300), `/gonderimler/${dispatchId}`);
    return getDispatch(sql, dispatchId);
  }
}

async function afterSent(sql: Sql, dispatchId: string, userId: string) {
  const items = await sql<{ applicationId: string; studentId: string }[]>`
    SELECT i.application_id AS "applicationId", a.student_id AS "studentId"
    FROM bureau_dispatch_items i JOIN applications a ON a.id = i.application_id WHERE i.dispatch_id = ${dispatchId}`;
  for (const it of items) {
    await sql`
      INSERT INTO application_events (application_id, actor_id, type, note)
      VALUES (${it.applicationId}, ${userId}, 'staj_burosuna_iletildi', ${dispatchId})`;
    await notify(
      sql,
      it.studentId,
      'Başvurunuz staj bürosuna iletildi',
      'Onaylı EK-1 formunuz ve EK-3 bilgileriniz SGK işe giriş işlemleri için Fakülte Staj Bürosuna gönderildi.',
      `/basvurular/${it.applicationId}`,
    );
  }
  await notifyRole(sql, 'staj_burosu', 'Yeni staj listesi', `${items.length} öğrencinin EK-3 listesi ve onaylı EK-1 formları gönderildi.`, `/gonderimler/${dispatchId}`);
}

export async function listDispatches(sql: Sql) {
  return sql`
    SELECT d.id, d.recipient, d.cc, d.subject, d.status, d.transport, d.error, d.attempts,
           d.created_at AS "createdAt", d.sent_at AS "sentAt", u.full_name AS "createdBy",
           (SELECT count(*)::int FROM bureau_dispatch_items i WHERE i.dispatch_id = d.id) AS "count"
    FROM bureau_dispatches d JOIN users u ON u.id = d.created_by
    ORDER BY d.created_at DESC LIMIT 100`;
}

export async function getDispatch(sql: Sql, id: string) {
  const [d] = await sql`
    SELECT d.id, d.recipient, d.cc, d.subject, d.body, d.status, d.transport, d.message_id AS "messageId",
           d.error, d.attempts, d.excel_path IS NOT NULL AS "hasExcel", d.eml_path IS NOT NULL AS "hasEml",
           d.created_at AS "createdAt", d.sent_at AS "sentAt", u.full_name AS "createdBy"
    FROM bureau_dispatches d JOIN users u ON u.id = d.created_by WHERE d.id = ${id}`;
  if (!d) throw new HttpError(404, 'Gönderim bulunamadı');
  const items = await sql`
    SELECT i.row_no AS "rowNo", i.application_id AS "applicationId", i.ek3_source AS "ek3Source", i.ek1_kind AS "ek1Kind",
           a.form->>'fullName' AS "fullName", a.form->>'studentNo' AS "studentNo",
           a.form->>'startDate' AS "startDate", a.form->>'endDate' AS "endDate", a.form->>'companyName' AS "companyName"
    FROM bureau_dispatch_items i JOIN applications a ON a.id = i.application_id
    WHERE i.dispatch_id = ${id} ORDER BY i.row_no`;
  return { ...d, items };
}

/** Göndermeden önce Excel önizlemesi. */
export async function previewWorkbook(deps: BureauDeps, ids?: string[]): Promise<{ name: string; xlsx: Buffer }> {
  const apps = await listPending(deps.sql, ids);
  if (!apps.length) throw new HttpError(409, 'Staj bürosuna gönderilecek onaylı başvuru yok');
  const built = await build(apps);
  const today = toIso(deps.now());
  const department = apps[0]!.department;
  const xlsx = await buildBureauWorkbook(built.rows, built.summary, { department, date: trDate(today) });
  return { name: `EK-3_Onizleme_${today}.xlsx`, xlsx };
}
