import ExcelJS from 'exceljs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadChecklist } from '../src/checklist/load.js';
import { loadConfig } from '../src/config.js';
import { createSql, type Sql } from '../src/db.js';
import { migrate } from '../src/lib/migrate.js';
import { seed } from '../src/lib/seed-data.js';
import { MockProvider } from '../src/llm/mock.js';
import type { LlmProvider } from '../src/llm/types.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://staj:staj@localhost:5432/staj_test';

export async function setup(opts: { llm?: LlmProvider; today?: string } = {}): Promise<{ app: FastifyInstance; sql: Sql }> {
  const sql = createSql(TEST_DB);
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(sql);
  await seed(sql);
  const storage = await mkdtemp(path.join(tmpdir(), 'staj-test-'));
  const cfg = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, STORAGE_DIR: storage } as NodeJS.ProcessEnv);
  const app = await buildApp({
    cfg,
    sql,
    llm: opts.llm ?? new MockProvider(),
    checklist: loadChecklist(),
    now: () => new Date(`${opts.today ?? '2026-06-01'}T09:00:00Z`),
  });
  return { app, sql };
}

export async function login(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/mock-login', payload: { email } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'staj_sid')!;
  return `${c.name}=${c.value}`;
}

/** pdftoppm'in açabileceği en küçük geçerli PDF. */
export const TINY_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

export async function ek3Xlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('EK-3');
  ws.addRow(['Sıra', 'T.C. Kimlik No', 'Adı Soyadı', 'Staj Başlama', 'Staj Bitiş', 'Staj Gün Sayısı']);
  ws.addRow([1, '10000000146', 'Ayşe Yılmaz', '2026-08-03', '2026-08-28', 20]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function multipartBody(filename: string, content: Buffer, mime: string) {
  const boundary = '----stajtest' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, content, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export const validForm = {
  fullName: 'Ayşe Yılmaz',
  birthDate: '2003-04-12',
  nationalId: '10000000146',
  studentNo: '202113709001',
  phone: '0532 123 45 67',
  email: 'ayse.yilmaz@ogr.balikesir.edu.tr',
  internshipNo: 'I',
  internshipType: 'yaz',
  isPaid: false,
  saturdayIncluded: false,
  startDate: '2026-08-03',
  endDate: '2026-08-28',
  declaredDays: 20,
  companyName: 'Örnek Yazılım A.Ş.',
  isPublicInstitution: false,
  isAbroad: false,
};
