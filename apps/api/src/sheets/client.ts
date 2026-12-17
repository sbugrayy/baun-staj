import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Config } from '../config.js';

export type SheetCell = string | number | boolean | null;

export interface SheetWriteResult {
  /** google: tabloya yazıldı. dosya: kimlik bilgisi yok, STORAGE_DIR/sheets-outbox'a JSON yazıldı. */
  mode: 'google' | 'dosya';
  /** Tablo bağlantısı (google) ya da yazılan dosyanın yolu (dosya). */
  target: string;
  rowCount: number;
}

export interface SheetsClient {
  readonly kind: 'google' | 'dosya';
  /** Sayfayı (sekmeyi) baştan yazar: önce temizler, sonra başlık + satırları koyar. */
  replaceSheet(tab: string, rows: SheetCell[][]): Promise<SheetWriteResult>;
}

/** Google servis hesabı anahtar dosyasının kullandığımız alanları. */
export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export class SheetsApiError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

/** Tablo kimliği ya da tam bağlantı (…/spreadsheets/d/<id>/edit) verilebilir. */
export function parseSpreadsheetId(v: string): string {
  return /\/spreadsheets\/d\/([\w-]+)/.exec(v)?.[1] ?? v.trim();
}

/** A1 gösterimi için sekme adı ('Başvurular'!A1). */
const quoteTab = (tab: string) => `'${tab.replace(/'/g, "''")}'`;

/**
 * Google Sheets API v4 ile servis hesabı (JWT, RS256) kullanan küçük istemci; googleapis paketine gerek yok.
 * Tablo servis hesabının e-postasıyla "Düzenleyici" olarak paylaşılmış olmalı.
 */
export class GoogleSheetsClient implements SheetsClient {
  readonly kind = 'google' as const;
  private token?: { value: string; exp: number };

  constructor(
    private readonly account: ServiceAccount,
    private readonly spreadsheetId: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly apiBase = 'https://sheets.googleapis.com/v4',
  ) {}

  private async accessToken(): Promise<string> {
    const nowSec = Math.floor(this.now().getTime() / 1000);
    if (this.token && this.token.exp - 60 > nowSec) return this.token.value;
    const tokenUri = this.account.token_uri ?? 'https://oauth2.googleapis.com/token';
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(JSON.stringify({ iss: this.account.client_email, scope: SCOPE, aud: tokenUri, iat: nowSec, exp: nowSec + 3600 }));
    const signature = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(this.account.private_key).toString('base64url');
    const res = await this.fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${signature}` }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error_description?: string; error?: string } | null;
    if (!res.ok || !data?.access_token) {
      throw new SheetsApiError(res.status, `Google kimlik doğrulaması başarısız: ${data?.error_description ?? data?.error ?? `HTTP ${res.status}`}`);
    }
    this.token = { value: data.access_token, exp: nowSec + (data.expires_in ?? 3600) };
    return this.token.value;
  }

  private async call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.apiBase}/spreadsheets/${this.spreadsheetId}${url}`, {
      method,
      headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
    if (!res.ok) {
      const hint =
        res.status === 403
          ? ` Tabloyu ${this.account.client_email} adresiyle Düzenleyici olarak paylaşın.`
          : res.status === 404
            ? ' GOOGLE_SHEETS_ID doğru mu?'
            : '';
      throw new SheetsApiError(res.status, `Google Sheets: ${data?.error?.message ?? `HTTP ${res.status}`}.${hint}`);
    }
    return data as T;
  }

  /** Sekme yoksa ilk satırı dondurulmuş olarak ekler. */
  private async ensureTab(tab: string): Promise<void> {
    const meta = await this.call<{ sheets?: { properties: { title: string } }[] }>('GET', '?fields=sheets.properties.title');
    if (meta.sheets?.some((s) => s.properties.title === tab)) return;
    await this.call('POST', ':batchUpdate', {
      requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }],
    });
  }

  async replaceSheet(tab: string, rows: SheetCell[][]): Promise<SheetWriteResult> {
    await this.ensureTab(tab);
    const range = encodeURIComponent(quoteTab(tab));
    await this.call('POST', `/values/${range}:clear`, {});
    const values = rows.map((r) => r.map((c) => (c == null ? '' : c)));
    await this.call('PUT', `/values/${encodeURIComponent(`${quoteTab(tab)}!A1`)}?valueInputOption=RAW`, { values });
    return { mode: 'google', target: `https://docs.google.com/spreadsheets/d/${this.spreadsheetId}/edit`, rowCount: Math.max(rows.length - 1, 0) };
  }
}

/** Kimlik bilgisi yokken kullanılır: tablo yerine STORAGE_DIR/sheets-outbox/ altına JSON yazar. */
export class FileSheetsClient implements SheetsClient {
  readonly kind = 'dosya' as const;
  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async replaceSheet(tab: string, rows: SheetCell[][]): Promise<SheetWriteResult> {
    const dir = path.join(this.dir, 'sheets-outbox');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `${this.now().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(file, JSON.stringify({ tab, rows }, null, 2));
    return { mode: 'dosya', target: file, rowCount: Math.max(rows.length - 1, 0) };
  }
}

/** GOOGLE_SERVICE_ACCOUNT_JSON (düz JSON ya da base64) veya GOOGLE_SERVICE_ACCOUNT_FILE'dan anahtarı okur. */
export function loadServiceAccount(cfg: Pick<Config, 'GOOGLE_SERVICE_ACCOUNT_JSON' | 'GOOGLE_SERVICE_ACCOUNT_FILE'>): ServiceAccount | undefined {
  let raw = cfg.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (raw && !raw.trimStart().startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
  if (!raw && cfg.GOOGLE_SERVICE_ACCOUNT_FILE) raw = readFileSync(cfg.GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8');
  if (!raw) return undefined;
  let parsed: Partial<ServiceAccount>;
  try {
    parsed = JSON.parse(raw) as Partial<ServiceAccount>;
  } catch {
    throw new Error('Google servis hesabı anahtarı JSON olarak okunamadı');
  }
  if (!parsed.client_email || !parsed.private_key) throw new Error('Google servis hesabı anahtarında client_email ve private_key olmalı');
  // .env'de tek satıra yazılan anahtarlarda \n kaçışlı gelir.
  return { client_email: parsed.client_email, private_key: parsed.private_key.replace(/\\n/g, '\n'), token_uri: parsed.token_uri };
}

export function createSheetsClient(cfg: Config, fetchImpl?: typeof fetch): SheetsClient {
  const account = loadServiceAccount(cfg);
  if (account && cfg.GOOGLE_SHEETS_ID) return new GoogleSheetsClient(account, parseSpreadsheetId(cfg.GOOGLE_SHEETS_ID), fetchImpl);
  return new FileSheetsClient(cfg.STORAGE_DIR);
}
