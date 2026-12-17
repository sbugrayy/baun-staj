import type { ApplicationForm } from '@baun-staj/shared';
import ExcelJS from 'exceljs';

/** EK-3 "MF Staj ve Staj Ücretlerine İşsizlik Fonu Katkı Listesi" A–U sütunları. */
export const EK3_COLUMNS = [
  'Sıra No',
  'Adı Soyadı',
  'T.C. Kimlik No - Yabancı Uyruk ve Kimlik No',
  'Bölümü',
  'Öğrenci No',
  'Öğrenci Cep Tel No',
  'Doğum Tarihi (gün-ay-yıl)',
  'Cumartesi Günü Dahil - Değil',
  'Staj Başlama Tarihi',
  'Staj Bitiş Tarihi',
  'Staj Gün Sayısı',
  'e-posta adresi (öğrenciye işe giriş bildirgesi göndermek için)',
  'Stajın Adı',
  'İşletme Adı',
  'İşletme Adresi',
  'İşletmedeki Personel Sayısı',
  'İşletme İlgili Kişi Tel No',
  'İşletme Vergi No',
  'İşletme Vergi Dairesi',
  'İşletme Banka Adı',
  'İşletme IBAN No',
] as const;

export const EK3_TITLE = 'MÜHENDİSLİK FAKÜLTESİ STAJ VE STAJ ÜCRETLERİNE İŞSİZLİK FONU KATKI LİSTESİ';

/** Tarih sütunları (0 tabanlı): doğum, başlama, bitiş. */
const DATE_COLS = new Set([6, 8, 9]);

export type Ek3Cell = string | number | Date | null;
export type Ek3Row = Ek3Cell[];

const isoToDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Yüklenen EK-3 yoksa ya da okunamıyorsa satırı başvuru formundan kurar (işletme ayrıntıları boş kalır). */
export function rowFromForm(form: ApplicationForm, department: string): Ek3Row {
  const row: Ek3Row = new Array(EK3_COLUMNS.length).fill(null);
  row[1] = form.fullName;
  row[2] = form.nationalId;
  row[3] = department;
  row[4] = form.studentNo;
  row[5] = form.phone;
  row[6] = isoToDate(form.birthDate);
  row[7] = form.saturdayIncluded ? 'Dahil' : 'Değil';
  row[8] = isoToDate(form.startDate);
  row[9] = isoToDate(form.endDate);
  row[10] = form.declaredDays;
  row[11] = form.email;
  row[12] = `Staj-${form.internshipNo}`;
  row[13] = form.companyName;
  return row;
}

function cellValue(v: ExcelJS.CellValue): Ek3Cell {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number' || typeof v === 'string') return typeof v === 'string' ? v.trim() || null : v;
  if (typeof v === 'boolean') return v ? 'E' : 'H';
  if (typeof v === 'object') {
    if ('result' in v) return cellValue((v as { result: ExcelJS.CellValue }).result);
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join('').trim() || null;
    if ('text' in v) return String((v as { text: unknown }).text).trim() || null;
  }
  return String(v);
}

const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');

/**
 * Öğrencinin yüklediği EK-3 dosyasında kendi satırını bulur: öğrenci no ya da
 * T.C. kimlik no'nun geçtiği ilk satır. Satır A–U düzeninde değilse null döner.
 */
export async function rowFromUploadedEk3(file: string, form: ApplicationForm): Promise<Ek3Row | null> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(file);
  } catch {
    return null;
  }
  const ws = wb.worksheets[0];
  if (!ws) return null;
  const keys = [digits(form.studentNo), digits(form.nationalId)].filter((k) => k.length >= 5);
  let found: Ek3Row | null = null;
  ws.eachRow({ includeEmpty: false }, (row) => {
    if (found) return;
    const cells: Ek3Row = [];
    for (let c = 1; c <= EK3_COLUMNS.length; c++) cells.push(cellValue(row.getCell(c).value));
    // Şablona uygun satır: C (TC) ya da E (öğrenci no) eşleşmeli
    if (keys.includes(digits(cells[2])) || keys.includes(digits(cells[4]))) {
      if (cells.filter((x) => x !== null).length >= 10) found = cells;
    }
  });
  return found;
}

export interface SummaryRow {
  rowNo: number;
  studentNo: string;
  fullName: string;
  internship: string;
  type: string;
  ek1File: string;
  ek3Source: 'xlsx' | 'form';
  note: string;
}

/** Staj bürosuna giden toplu EK-3 listesini üretir. */
export async function buildBureauWorkbook(rows: Ek3Row[], summary: SummaryRow[], meta: { department: string; date: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BAÜ Staj Sistemi';
  wb.created = new Date();
  const ws = wb.addWorksheet('EK-3', { views: [{ state: 'frozen', ySplit: 2 }] });

  ws.mergeCells(1, 1, 1, EK3_COLUMNS.length);
  const title = ws.getCell(1, 1);
  title.value = `${EK3_TITLE} — ${meta.department.toLocaleUpperCase('tr-TR')} (${meta.date})`;
  title.font = { bold: true, size: 12 };
  title.alignment = { horizontal: 'center' };

  const head = ws.getRow(2);
  EK3_COLUMNS.forEach((h, i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F2' } };
    c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
  });
  head.height = 48;

  rows.forEach((r, idx) => {
    const row = ws.getRow(3 + idx);
    r.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = i === 0 ? idx + 1 : v;
      if (DATE_COLS.has(i) && v instanceof Date) c.numFmt = 'dd.mm.yyyy';
      // TC, telefon, vergi no, IBAN metin olarak kalsın (baştaki sıfırlar kaybolmasın)
      if ([2, 4, 5, 16, 17, 20].includes(i) && v != null) c.value = String(v);
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });
  });
  ws.columns.forEach((col, i) => {
    col.width = [6, 22, 16, 22, 14, 15, 12, 10, 12, 12, 8, 30, 10, 26, 34, 10, 15, 13, 16, 16, 30][i] ?? 14;
  });

  const s = wb.addWorksheet('Gönderim özeti');
  s.addRow(['Sıra No', 'Öğrenci No', 'Adı Soyadı', 'Staj', 'Tür', 'Ekteki EK-1 dosyası', 'EK-3 satırının kaynağı', 'Not']).font = { bold: true };
  for (const r of summary) {
    s.addRow([
      r.rowNo,
      r.studentNo,
      r.fullName,
      r.internship,
      r.type,
      r.ek1File,
      r.ek3Source === 'xlsx' ? 'Öğrencinin EK-3 dosyası' : 'Başvuru formu (EK-3 okunamadı)',
      r.note,
    ]);
  }
  s.columns.forEach((col, i) => (col.width = [8, 14, 22, 8, 10, 44, 30, 40][i] ?? 14));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Sahte veri ve testler için öğrencinin dolduracağı EK-3 şablonunu üretir. */
export async function studentEk3Template(row: Ek3Row): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sayfa1');
  ws.mergeCells(1, 1, 1, EK3_COLUMNS.length);
  ws.getCell(1, 1).value = EK3_TITLE;
  EK3_COLUMNS.forEach((h, i) => (ws.getCell(2, i + 1).value = h));
  row.forEach((v, i) => (ws.getCell(3, i + 1).value = i === 0 ? 1 : v));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
