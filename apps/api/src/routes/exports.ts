import { APPLICATION_STATUSES, type ApplicationForm, type ApplicationStatus, STATUS_LABELS, toIso } from '@baun-staj/shared';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';
import type { Sql } from '../db.js';
import { HttpError } from '../lib/http.js';
import type { SheetCell } from '../sheets/client.js';

/**
 * Komisyonun başvuru listesi. Kişisel veriyi en aza indirmek için T.C. kimlik no, doğum tarihi ve
 * telefon aktarılmaz (bunlar yalnızca staj bürosuna giden EK-3 listesinde yer alır).
 */
export const EXPORT_COLUMNS = [
  'Öğrenci No',
  'Ad Soyad',
  'Staj',
  'Tür',
  'Ücretli',
  'Kamu kurumu',
  'Yurt dışı',
  'İşyeri',
  'Başlangıç',
  'Bitiş',
  'İş günü',
  'Cumartesi',
  'Durum',
  'Son ön kontrol',
  'Israr',
  'Gönderim',
  'Staj bürosuna iletildi',
  'Defter',
  'Kabul edilen gün',
  'Sicil fişi',
] as const;

const DATE_COLS = new Set([8, 9, 15, 16]);

const LOGBOOK_LABELS: Record<string, string> = {
  komisyon_bekliyor: 'Komisyon bekliyor',
  duzeltme_istendi: 'Düzeltme istendi',
  kabul: 'Kabul',
  ret: 'Ret',
};

interface ExportRow {
  status: ApplicationStatus;
  form: ApplicationForm;
  submittedAt: Date | null;
  insisted: boolean;
  lastVerdict: string | null;
  dispatchedAt: Date | null;
  logbookStatus: string | null;
  acceptedDays: number | null;
  hasEvaluation: boolean;
  studentNo: string | null;
  studentName: string;
}

type Cell = string | number | Date | null;

const yesNo = (v: boolean | undefined) => (v ? 'Evet' : 'Hayır');

export async function exportRows(sql: Sql, status?: ApplicationStatus): Promise<Cell[][]> {
  const rows = await sql<ExportRow[]>`
    SELECT a.status, a.form, a.submitted_at AS "submittedAt", a.insist_reason IS NOT NULL AS "insisted",
           u.full_name AS "studentName", u.student_no AS "studentNo",
           (SELECT verdict FROM check_runs c WHERE c.application_id = a.id ORDER BY created_at DESC LIMIT 1) AS "lastVerdict",
           (SELECT d.sent_at FROM bureau_dispatch_items i JOIN bureau_dispatches d ON d.id = i.dispatch_id
             WHERE i.application_id = a.id AND d.status IN ('gonderildi', 'kaydedildi')) AS "dispatchedAt",
           l.status AS "logbookStatus", l.accepted_days AS "acceptedDays",
           EXISTS (SELECT 1 FROM evaluation_forms e WHERE e.application_id = a.id) AS "hasEvaluation"
    FROM applications a JOIN users u ON u.id = a.student_id
    LEFT JOIN logbooks l ON l.application_id = a.id
    WHERE a.status <> 'taslak' ${status ? sql`AND a.status = ${status}` : sql``}
    ORDER BY a.start_date, u.student_no`;
  return rows.map((r) => {
    const f = r.form;
    return [
      r.studentNo ?? f.studentNo,
      r.studentName || f.fullName,
      `Staj-${f.internshipNo}`,
      f.internshipType === 'yaz' ? 'Yaz' : 'Dönem içi',
      yesNo(f.isPaid),
      yesNo(f.isPublicInstitution),
      yesNo(f.isAbroad),
      f.companyName,
      new Date(`${f.startDate}T00:00:00Z`),
      new Date(`${f.endDate}T00:00:00Z`),
      f.declaredDays,
      f.saturdayIncluded ? 'Dahil' : 'Değil',
      STATUS_LABELS[r.status],
      r.lastVerdict === 'gecti' ? 'Geçti' : r.lastVerdict === 'geri_cevrildi' ? 'Geri çevrildi' : '',
      r.insisted ? 'Evet' : '',
      r.submittedAt,
      r.dispatchedAt,
      r.logbookStatus ? (LOGBOOK_LABELS[r.logbookStatus] ?? r.logbookStatus) : '',
      r.acceptedDays,
      r.hasEvaluation ? 'Geldi' : '',
    ];
  });
}

/** Sheets'e düz metin gider; tarihler sıralanabilsin diye YYYY-AA-GG. */
function toSheetCell(v: Cell): SheetCell {
  if (v instanceof Date) return toIso(v);
  return v;
}

function csvCell(v: Cell): string {
  const s = v == null ? '' : v instanceof Date ? toIso(v) : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function toXlsx(rows: Cell[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BAÜ Staj Sistemi';
  const ws = wb.addWorksheet('Başvurular', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow([...EXPORT_COLUMNS]).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, i) => {
    c.width = i === 1 || i === 7 ? 28 : DATE_COLS.has(i) ? 12 : 14;
    if (DATE_COLS.has(i)) c.numFmt = 'dd.mm.yyyy';
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: EXPORT_COLUMNS.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const filterSchema = z.object({ status: z.enum(APPLICATION_STATUSES).optional().or(z.literal('').transform(() => undefined)) });

export async function exportRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const sheets = deps.sheets!;
  const stamp = () => toIso(deps.now());

  // İndirme: başvuru listesini görebilen tüm personel (öğrenci hariç).
  app.get('/api/exports/applications.xlsx', async (req, reply) => {
    requireUser(req, 'komisyon', 'danisman', 'staj_burosu');
    const { status } = filterSchema.parse(req.query);
    const buf = await toXlsx(await exportRows(sql, status));
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', `attachment; filename="staj-basvurulari-${stamp()}.xlsx"`);
    reply.header('cache-control', 'private, no-store');
    return reply.send(buf);
  });

  app.get('/api/exports/applications.csv', async (req, reply) => {
    requireUser(req, 'komisyon', 'danisman', 'staj_burosu');
    const { status } = filterSchema.parse(req.query);
    const rows = await exportRows(sql, status);
    // Excel'in Türkçe karakterleri ve ; ayracını doğru açması için BOM.
    const text = '\uFEFF' + [EXPORT_COLUMNS, ...rows].map((r) => (r as Cell[]).map(csvCell).join(';')).join('\r\n');
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="staj-basvurulari-${stamp()}.csv"`);
    reply.header('cache-control', 'private, no-store');
    return reply.send(text);
  });

  // Google Sheets: yalnızca komisyon aktarır.
  app.get('/api/exports/sheets', async (req) => {
    requireUser(req, 'komisyon');
    const history = await sql`
      SELECT e.id, e.mode, e.status, e.tab, e.filter, e.row_count AS "rowCount", e.target, e.error,
             e.created_at AS "createdAt", u.full_name AS "createdByName"
      FROM sheet_exports e JOIN users u ON u.id = e.created_by ORDER BY e.created_at DESC LIMIT 10`;
    return { mode: sheets.kind, tab: cfg.GOOGLE_SHEETS_TAB, history };
  });

  app.post('/api/exports/sheets', async (req) => {
    const user = requireUser(req, 'komisyon');
    const { status } = filterSchema.parse(req.body ?? {});
    const rows = await exportRows(sql, status);
    const values: SheetCell[][] = [[...EXPORT_COLUMNS], ...rows.map((r) => r.map(toSheetCell))];
    try {
      const result = await sheets.replaceSheet(cfg.GOOGLE_SHEETS_TAB, values);
      const [row] = await sql<{ id: string; createdAt: string }[]>`
        INSERT INTO sheet_exports (created_by, mode, status, tab, filter, row_count, target)
        VALUES (${user.id}, ${result.mode}, 'tamam', ${cfg.GOOGLE_SHEETS_TAB}, ${status ?? null}, ${result.rowCount},
                ${result.mode === 'google' ? result.target : null})
        RETURNING id, created_at AS "createdAt"`;
      // Deneme modunda sunucudaki dosya yolu arayüze gösterilmez.
      return { id: row!.id, mode: result.mode, rowCount: result.rowCount, url: result.mode === 'google' ? result.target : null };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await sql`
        INSERT INTO sheet_exports (created_by, mode, status, tab, filter, row_count, error)
        VALUES (${user.id}, ${sheets.kind}, 'hata', ${cfg.GOOGLE_SHEETS_TAB}, ${status ?? null}, 0, ${message})`;
      req.log.warn({ err }, 'Google Sheets aktarımı başarısız');
      throw new HttpError(502, message);
    }
  });
}
