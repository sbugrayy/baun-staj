import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ApplicationForm } from '@baun-staj/shared';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { pdfToImages, readXlsx } from '../src/lib/documents.js';
import { openXlsx } from '../src/lib/xlsx.js';
import { bureauRow, ek3Mismatches, findEk3Row, rowFromForm, studentEk3Template } from '../src/mail/ek3.js';
import { login, multipartBody, setup, submitAndWait, TINY_PDF, validForm } from './helpers.js';

const AYSE = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const form = validForm as unknown as ApplicationForm;
const DEPARTMENT = 'Bilgisayar Mühendisliği';

/** Açılınca sınırı aşan, kendisi küçük bir xlsx. */
async function hugeXlsx(): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await studentEk3Template(rowFromForm(form, DEPARTMENT)));
  zip.file('xl/worksheets/sheet1.xml', Buffer.alloc(30 * 1024 * 1024, 0x20));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } });
}

const pngSize = (base64: string) => {
  const b = Buffer.from(base64, 'base64');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

describe('yüklenen dosyaların okunma sınırları', () => {
  it('şablon Excel okunur; tarih, zengin metin ve formül sonucu düz değere çevrilir', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sayfa1');
    ws.addRow(['a', new Date('2026-08-03T00:00:00Z'), { richText: [{ text: 'Ay' }, { text: 'şe' }] }, { formula: '1+1', result: 2 }, true]);
    ws.getCell(3, 2).value = 'üçüncü satır';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { sheets } = await openXlsx(buf);
    expect(sheets).toEqual([{ name: 'Sayfa1', rows: [['a', new Date('2026-08-03T00:00:00Z'), 'Ayşe', 2, true], [null, 'üçüncü satır']] }]);
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'xlsx-')), 'a.xlsx');
    await writeFile(file, buf);
    expect(await readXlsx(file)).toEqual({ sheetCount: 1, rows: [['a', '2026-08-03', 'Ayşe', '2', 'true'], ['', 'üçüncü satır']] });
  });

  it('açılınca çok büyüyen Excel 413 alır, bozuk dosya hata verir', async () => {
    await expect(openXlsx(await hugeXlsx())).rejects.toMatchObject({ statusCode: 413 });
    await expect(openXlsx(Buffer.from('PK\x03\x04 bozuk'))).rejects.toThrow();
  });

  it('A4 sayfa istenen çözünürlükte çizilir', async () => {
    const file = path.join(await mkdtemp(path.join(tmpdir(), 'pdf-')), 'a4.pdf');
    await writeFile(file, TINY_PDF);
    expect(pngSize((await pdfToImages(file))[0]!.base64)).toEqual([1075, 1521]);
  });
});

describe('EK-3 satırı onaylanan formla karşılaştırılır', () => {
  const uploaded = () => {
    const row = rowFromForm(form, DEPARTMENT);
    row[14] = 'Altıeylül, Balıkesir';
    row[20] = 'TR330006100519786457841326';
    return row;
  };

  it('aynı satırda fark yok; farklı kimlik, tarih ve gün bildirilir', () => {
    expect(ek3Mismatches(uploaded(), form)).toEqual([]);
    const row = uploaded();
    row[2] = 10000000078;
    row[8] = '03.08.2026';
    row[9] = '04.09.2026';
    row[10] = '25 gün';
    expect(ek3Mismatches(row, form)).toEqual([
      'T.C. kimlik no (EK-3: 10000000078, form: 10000000146)',
      'bitiş tarihi (EK-3: 04.09.2026, form: 28.08.2026)',
      'gün sayısı (EK-3: 25, form: 20)',
    ]);
  });

  it('boş ya da tanınmayan biçimdeki hücre farklı sayılmaz', () => {
    const row = uploaded();
    row[8] = '3 Ağustos 2026';
    row[9] = null;
    row[10] = null;
    expect(ek3Mismatches(row, form)).toEqual([]);
  });

  it('büroya giden satırda öğrenci ve staj bilgisi formdan, işletme ayrıntısı Excel’den gelir', async () => {
    const row = uploaded();
    row[2] = '10000000078';
    row[9] = new Date('2026-09-30T00:00:00Z');
    row[13] = 'Başka Şirket';
    const { sheets } = await openXlsx(await studentEk3Template(row));
    const out = bureauRow(form, DEPARTMENT, findEk3Row(sheets[0]!.rows, form));
    expect(out.slice(1, 14)).toEqual(rowFromForm(form, DEPARTMENT).slice(1, 14));
    expect([out[14], out[20]]).toEqual(['Altıeylül, Balıkesir', 'TR330006100519786457841326']);
  });
});

describe('öğrenci kotaları', () => {
  let app: FastifyInstance;
  let sql: Sql;
  afterEach(async () => {
    await app.close();
    await sql.end();
  });

  const create = (cookie: string) =>
    app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form: validForm, kvkkConsent: true } });
  const upload = (cookie: string, id: string, buf: Buffer) => {
    const { payload, headers } = multipartBody('ek3.xlsx', buf, XLSX);
    return app.inject({ method: 'POST', url: `/api/applications/${id}/documents/ek3`, headers: { ...headers, cookie }, payload });
  };

  it('en çok 5 açık başvuru; biri silinince yenisi açılır', async () => {
    ({ app, sql } = await setup());
    const cookie = await login(app, AYSE);
    const [before] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM applications a JOIN users u ON u.id = a.student_id
      WHERE u.email = ${AYSE} AND a.status IN ('taslak', 'on_kontrolde', 'on_kontrol_hatasi', 'ai_geri_cevirdi', 'duzeltme_istendi')`;
    const results = await Promise.all(Array.from({ length: 9 }, () => create(cookie)));
    const made = results.filter((r) => r.statusCode === 201);
    expect(made).toHaveLength(5 - before!.n);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9 - made.length);
    await app.inject({ method: 'DELETE', url: `/api/applications/${made[0]!.json().id}`, headers: { cookie } });
    expect((await create(cookie)).statusCode).toBe(201);
  });

  it('günlük ön kontrol hakkı dolunca 429; EK-3 formla tutmuyorsa E07 bildirir', async () => {
    ({ app, sql } = await setup({ env: { STUDENT_DAILY_CHECKS: '2' } }));
    const cookie = await login(app, AYSE);
    const id = (await create(cookie)).json().id;
    expect((await upload(cookie, id, await hugeXlsx())).statusCode).toBe(413);
    const row = rowFromForm(form, DEPARTMENT);
    row[10] = 25;
    expect((await upload(cookie, id, await studentEk3Template(row))).statusCode).toBe(201);
    const first = await submitAndWait(app, id, cookie);
    const e07 = first.report.findings.filter((f: { itemId: string }) => f.itemId === 'E07');
    expect(e07.map((f: { message: string }) => f.message).join()).toContain('gün sayısı (EK-3: 25, form: 20)');
    expect((await submitAndWait(app, id, cookie)).status).toBe('ai_geri_cevirdi');
    const third = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
    expect(third.statusCode).toBe(429);
    expect(third.json().error ?? third.body).toContain('ön kontrol hakkınız doldu. 24 saat sonra');
  });
});

it('arayüz satır içi betik taşımaz (CSP yalnız kendi dosyalarımıza izin verir)', async () => {
  const html = await readFile(new URL('../../web/index.html', import.meta.url), 'utf8');
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  expect(html).not.toMatch(/\son\w+=/);
});
