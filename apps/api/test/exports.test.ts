import { generateKeyPairSync, createVerify } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import type { Sql } from '../src/db.js';
import { seedDemoApplications } from '../src/lib/demo-applications.js';
import { seedDemoClosings } from '../src/lib/demo-closings.js';
import { MockProvider } from '../src/llm/mock.js';
import { EXPORT_COLUMNS } from '../src/routes/exports.js';
import {
  createSheetsClient,
  FileSheetsClient,
  GoogleSheetsClient,
  loadServiceAccount,
  parseSpreadsheetId,
  type SheetCell,
  type SheetsClient,
  type SheetWriteResult,
} from '../src/sheets/client.js';
import { login, setup } from './helpers.js';

const COMMISSION = 'komisyon@balikesir.edu.tr';

class FakeSheets implements SheetsClient {
  readonly kind = 'google' as const;
  calls: { tab: string; rows: SheetCell[][] }[] = [];
  fail?: string;
  async replaceSheet(tab: string, rows: SheetCell[][]): Promise<SheetWriteResult> {
    if (this.fail) throw new Error(this.fail);
    this.calls.push({ tab, rows });
    return { mode: 'google', target: 'https://docs.google.com/spreadsheets/d/TEST/edit', rowCount: rows.length - 1 };
  }
}

describe('başvuru listesini dışa aktarma', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const sheets = new FakeSheets();
  let commission: string;

  beforeAll(async () => {
    let storage: string;
    ({ app, sql, storage } = await setup({ sheets }));
    await seedDemoApplications(sql, storage);
    await seedDemoClosings(sql, storage, new MockProvider(), () => new Date('2026-12-17T09:00:00Z'));
    commission = await login(app, COMMISSION);
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('xlsx indirir; kimlik no, doğum tarihi ve telefon yer almaz', async () => {
    const res = await app.inject({ url: '/api/exports/applications.xlsx', headers: { cookie: commission } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/staj-basvurulari-2026-06-01\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.rawPayload as never);
    const ws = wb.worksheets[0]!;
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual([...EXPORT_COLUMNS]);
    expect(ws.rowCount).toBeGreaterThan(1);
    const text = JSON.stringify(ws.getSheetValues());
    const forms = await sql<{ nationalId: string; phone: string }[]>`
      SELECT form->>'nationalId' AS "nationalId", form->>'phone' AS phone FROM applications WHERE status <> 'taslak'`;
    expect(forms.length).toBe(ws.rowCount - 1);
    for (const f of forms) {
      expect(text).not.toContain(f.nationalId);
      if (f.phone) expect(text).not.toContain(f.phone);
    }
    expect(ws.getRow(2).getCell(9).value).toBeInstanceOf(Date);
  });

  it('CSV durum süzgecine uyar ve öğrenciye kapalıdır', async () => {
    const res = await app.inject({ url: '/api/exports/applications.csv?status=komisyon_onayladi', headers: { cookie: commission } });
    expect(res.statusCode).toBe(200);
    const lines = res.body.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(';'));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.slice(1).every((l) => l.includes('Komisyon onayladı'))).toBe(true);

    const student = await login(app, 'ayse.yilmaz@ogr.balikesir.edu.tr');
    const denied = await app.inject({ url: '/api/exports/applications.csv', headers: { cookie: student } });
    expect(denied.statusCode).toBe(403);
    const bad = await app.inject({ url: '/api/exports/applications.csv?status=yok', headers: { cookie: commission } });
    expect(bad.statusCode).toBe(400);
  });

  it('Google Sheets sekmesini başlık + satırlarla yazar ve kaydı tutar', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/exports/sheets', headers: { cookie: commission }, payload: {} });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.mode).toBe('google');
    expect(body.url).toContain('docs.google.com');
    const call = sheets.calls.at(-1)!;
    expect(call.tab).toBe('Başvurular');
    expect(call.rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(call.rows[1]![8]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.rowCount).toBe(call.rows.length - 1);

    const status = await app.inject({ url: '/api/exports/sheets', headers: { cookie: commission } });
    expect(status.json().history[0]).toMatchObject({ status: 'tamam', mode: 'google', rowCount: body.rowCount });
  });

  it('Google hatasını 502 ile döner ve hata kaydı düşer; danışman aktaramaz', async () => {
    sheets.fail = 'Google Sheets: The caller does not have permission.';
    const res = await app.inject({ method: 'POST', url: '/api/exports/sheets', headers: { cookie: commission }, payload: {} });
    sheets.fail = undefined;
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toMatch(/permission/);
    const status = await app.inject({ url: '/api/exports/sheets', headers: { cookie: commission } });
    expect(status.json().history[0]).toMatchObject({ status: 'hata' });

    const advisor = await login(app, 'danisman@balikesir.edu.tr');
    const denied = await app.inject({ method: 'POST', url: '/api/exports/sheets', headers: { cookie: advisor }, payload: {} });
    expect(denied.statusCode).toBe(403);
    const dl = await app.inject({ url: '/api/exports/applications.xlsx', headers: { cookie: advisor } });
    expect(dl.statusCode).toBe(200);
  });
});

describe('Google Sheets istemcisi', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const account = { client_email: 'staj@proje.iam.gserviceaccount.com', private_key: pem };

  it('JWT ile anahtar alır, sekmeyi açar, temizler ve yazar; anahtarı yeniden kullanır', async () => {
    const calls: { url: string; method: string; body?: string; auth?: string }[] = [];
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body instanceof URLSearchParams ? init.body.toString() : (init?.body as string | undefined);
      calls.push({ url, method: init?.method ?? 'GET', body, auth: (init?.headers as Record<string, string>)?.authorization });
      if (url.includes('oauth2')) return Response.json({ access_token: 'tok', expires_in: 3600 });
      if (url.endsWith('?fields=sheets.properties.title')) return Response.json({ sheets: [{ properties: { title: 'Sayfa1' } }] });
      return Response.json({});
    };
    const client = new GoogleSheetsClient(account, 'SID', fake, () => new Date('2026-06-01T09:00:00Z'));
    const r = await client.replaceSheet("Başvurular", [['A', 'B'], [1, null]]);
    expect(r).toEqual({ mode: 'google', target: 'https://docs.google.com/spreadsheets/d/SID/edit', rowCount: 1 });

    const assertion = new URLSearchParams(calls[0]!.body).get('assertion')!;
    const [h, c, s] = assertion.split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
    const claims = JSON.parse(Buffer.from(c!, 'base64url').toString());
    expect(claims).toMatchObject({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets' });

    expect(calls.map((x) => `${x.method} ${x.url.replace(/^.*\/spreadsheets\/SID/, '')}`)).toEqual([
      'POST https://oauth2.googleapis.com/token',
      'GET ?fields=sheets.properties.title',
      'POST :batchUpdate',
      `POST /values/${encodeURIComponent("'Başvurular'")}:clear`,
      `PUT /values/${encodeURIComponent("'Başvurular'!A1")}?valueInputOption=RAW`,
    ]);
    expect(JSON.parse(calls[4]!.body!)).toEqual({ values: [['A', 'B'], [1, '']] });
    expect(calls[1]!.auth).toBe('Bearer tok');

    await client.replaceSheet('Sayfa1', [['A']]);
    expect(calls.filter((x) => x.url.includes('oauth2'))).toHaveLength(1);
    expect(calls.filter((x) => x.url.endsWith(':batchUpdate'))).toHaveLength(1);
  });

  it('yetki hatasında paylaşma ipucu verir', async () => {
    const fake: typeof fetch = async (input) =>
      String(input).includes('oauth2')
        ? Response.json({ access_token: 'tok' })
        : Response.json({ error: { message: 'The caller does not have permission' } }, { status: 403 });
    const client = new GoogleSheetsClient(account, 'SID', fake);
    await expect(client.replaceSheet('X', [['A']])).rejects.toThrow(/staj@proje\.iam\.gserviceaccount\.com adresiyle Düzenleyici/);
  });

  it('anahtar yoksa dosyaya yazar; ayarlardan doğru istemciyi seçer', async () => {
    const storage = path.join(process.env.TMPDIR ?? '/tmp', `sheets-${Date.now()}`);
    const r = await new FileSheetsClient(storage).replaceSheet('Başvurular', [['A'], ['x']]);
    expect(r.mode).toBe('dosya');
    const files = await readdir(path.join(storage, 'sheets-outbox'));
    expect(JSON.parse(await readFile(path.join(storage, 'sheets-outbox', files[0]!), 'utf8'))).toEqual({ tab: 'Başvurular', rows: [['A'], ['x']] });

    expect(createSheetsClient(loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).kind).toBe('dosya');
    const json = Buffer.from(JSON.stringify({ ...account, private_key: pem.replace(/\n/g, '\\n') })).toString('base64');
    const cfg = loadConfig({ NODE_ENV: 'test', GOOGLE_SHEETS_ID: 'https://docs.google.com/spreadsheets/d/abc-123_X/edit#gid=0', GOOGLE_SERVICE_ACCOUNT_JSON: json } as NodeJS.ProcessEnv);
    expect(createSheetsClient(cfg).kind).toBe('google');
    expect(loadServiceAccount(cfg)!.private_key).toBe(pem);
    expect(parseSpreadsheetId(cfg.GOOGLE_SHEETS_ID!)).toBe('abc-123_X');
    expect(() => loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: '{"client_email":"x"}' })).toThrow(/private_key/);
  });
});
