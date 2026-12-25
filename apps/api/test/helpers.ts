import ExcelJS from 'exceljs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { Embedder, Reranker } from '../src/assistant/embeddings.js';
import { loadChecklist } from '../src/checklist/load.js';
import { loadConfig } from '../src/config.js';
import { createSql, type Sql } from '../src/db.js';
import { migrate } from '../src/lib/migrate.js';
import { seed } from '../src/lib/seed-data.js';
import { MockProvider } from '../src/llm/mock.js';
import type { LlmProvider } from '../src/llm/types.js';
import type { Mailer } from '../src/mail/mailer.js';
import type { SheetsClient } from '../src/sheets/client.js';
import type { TelegramClient } from '../src/telegram/client.js';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://staj:staj@localhost:5432/staj_test';

export async function setup(
  opts: {
    llm?: LlmProvider;
    today?: string;
    fetchImpl?: typeof fetch;
    mailer?: Mailer;
    telegram?: TelegramClient;
    sheets?: SheetsClient;
    env?: Record<string, string>;
    embedder?: Embedder;
    reranker?: Reranker | null;
  } = {},
): Promise<{ app: FastifyInstance; sql: Sql; storage: string }> {
  const sql = createSql(TEST_DB);
  await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(sql);
  await seed(sql);
  const storage = await mkdtemp(path.join(tmpdir(), 'staj-test-'));
  const cfg = loadConfig({ NODE_ENV: 'test', AUTH_MODE: 'mock', DATABASE_URL: TEST_DB, STORAGE_DIR: storage, ...opts.env } as NodeJS.ProcessEnv);
  const app = await buildApp({
    cfg,
    sql,
    llm: opts.llm ?? new MockProvider(),
    checklist: loadChecklist(),
    now: () => new Date(`${opts.today ?? '2026-06-01'}T09:00:00Z`),
    fetchImpl: opts.fetchImpl,
    mailer: opts.mailer,
    telegram: opts.telegram,
    embedder: opts.embedder,
    reranker: opts.reranker,
    sheets: opts.sheets,
  });
  return { app, sql, storage };
}

export async function login(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/mock-login', payload: { email } });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.body}`);
  const c = res.cookies.find((x) => x.name === 'staj_sid')!;
  return `${c.name}=${c.value}`;
}

/**
 * Elle kurulmuş küçük PDF: her resim XObject olarak sayfaya yerleştirilir. pdfimages/pdftoppm
 * ile açılabilir. Tam sayfa resim "taranmış kâğıt", küçük resim "ayrıca yapıştırılmış resim"dir.
 */
export function pdfWithImages(images: { x: number; y: number; w: number; h: number; px: [number, number]; fill?: number }[]): Buffer {
  const objs: string[] = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>'];
  const xo = images.map((_, i) => `/Im${i} ${5 + i} 0 R`).join(' ');
  objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<<${xo}>>>>/Contents 4 0 R>>`);
  const content = images.map((im, i) => `q ${im.w} 0 0 ${im.h} ${im.x} ${im.y} cm /Im${i} Do Q`).join('\n');
  objs.push(`<</Length ${content.length}>>stream\n${content}\nendstream`);
  for (const im of images) {
    const data = Buffer.alloc(im.px[0] * im.px[1], im.fill ?? 200).toString('latin1');
    objs.push(`<</Type/XObject/Subtype/Image/Width ${im.px[0]}/Height ${im.px[1]}/ColorSpace/DeviceGray/BitsPerComponent 8/Length ${data.length}>>stream\n${data}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj${o}\nendobj\n`;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Taranmış tek sayfalık PDF (sayfayı kaplayan tek resim). */
export const SCANNED_PDF = pdfWithImages([{ x: 0, y: 0, w: 595, h: 842, px: [60, 84] }]);

/** Bilgisayarda üretilmiş, tarama resmi olmayan en küçük PDF. */
export const DIGITAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** Testlerde varsayılan EK-1: taranmış kâğıt. */
export const TINY_PDF = SCANNED_PDF;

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

/** Metin satırları içeren küçük bir PDF (pdftotext ile okunabilir). Yalnız ASCII. */
export function textPdf(lines: string[]): Buffer {
  const content = ['BT', '/F1 10 Tf', '40 760 Td', '14 TL', ...lines.map((l) => `(${l.replace(/[()\\]/g, '')}) '`), 'ET'].join('\n');
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${Buffer.byteLength(content)}>>stream\n${content}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj${o}endobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/**
 * Başvuruyu ön kontrole gönderir ve arka plan işinin bitmesini bekler. Gönderim 202 döner; sonuç
 * (durum + son ön kontrol raporu) başvuru ayrıntısından okunur.
 */
export async function submitAndWait(app: FastifyInstance, id: string, cookie: string) {
  const sub = await app.inject({ method: 'POST', url: `/api/applications/${id}/submit`, headers: { cookie } });
  if (sub.statusCode !== 202) throw new Error(`submit failed (${sub.statusCode}): ${sub.body}`);
  await app.checks.idle();
  const detail = await app.inject({ method: 'GET', url: `/api/applications/${id}`, headers: { cookie } });
  const d = detail.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: d.status as string, report: d.lastCheck as any, checkError: d.checkError as string | null };
}
