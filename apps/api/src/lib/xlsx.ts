import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import JSZip from 'jszip';
import { HttpError } from './http.js';

/** Bir Office dosyasının açılmış hâlinin sınırları; staj belgeleri bunların çok altındadır. */
const MAX_ENTRIES = 2_000;
const MAX_XML_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

/** Okunan içeriğin sınırları: fazlası sessizce atlanır. */
const MAX_SHEETS = 10;
const MAX_ROWS = 2_000;
const MAX_COLS = 60;
const MAX_CELL_CHARS = 1_000;
const MAX_TOTAL_CHARS = 500_000;

const OPEN_TIMEOUT_MS = 15_000;
const WORKER_MEMORY_MB = 512;
const MAX_PARALLEL = 2;

export type XlsxCell = string | number | boolean | Date | null;
export interface XlsxSheet {
  name: string;
  /** Dolu satırlar; boş satırlar atlanır, hücreler A sütunundan başlar. */
  rows: XlsxCell[][];
}
export interface XlsxContent {
  sheets: XlsxSheet[];
}

const tooLarge = () => new HttpError(413, 'Excel ya da Word dosyası açılamayacak kadar büyük; yalnız doldurulmuş şablonu yükleyin');

/** Office dosyasını (zip) açar; açılmış boyutu sınırı aşarsa 413, zip değilse hata verir. */
export async function openOfficeZip(buf: Buffer): Promise<JSZip> {
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (entries.length > MAX_ENTRIES) throw tooLarge();
  let total = 0;
  for (const entry of entries) {
    // Başlıkta yazan boyuta güvenilmez, gerçekten açılan bayt sayılır
    const limit = Math.min(MAX_TOTAL_BYTES - total, /\.(xml|rels|vml)$/i.test(entry.name) ? MAX_XML_BYTES : MAX_TOTAL_BYTES);
    total += await inflatedSize(entry, limit);
  }
  return zip;
}

function inflatedSize(entry: JSZip.JSZipObject, limit: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const stream = entry.nodeStream() as NodeJS.ReadableStream & { destroy(): void };
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        stream.pause();
        stream.destroy();
        reject(tooLarge());
      }
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(size));
  });
}

// exceljs ayrı iş parçacığında çalışır: süresi ve belleği sınırlıdır, takılırsa sunucu beklemez.
const WORKER_CODE = `
const { parentPort, workerData } = require('node:worker_threads');
const ExcelJS = require(workerData.exceljs);
const L = workerData.limits;
let chars = 0;
const text = (s) => {
  const t = String(s).slice(0, Math.min(L.cellChars, Math.max(0, L.totalChars - chars)));
  chars += t.length;
  return t;
};
const value = (v, depth) => {
  if (v == null) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v !== 'object') return text(v);
  if (depth > 3) return null;
  if (Array.isArray(v.richText)) return text(v.richText.slice(0, 1000).map((r) => r.text).join(''));
  if ('result' in v) return value(v.result, depth + 1);
  if ('text' in v) return value(v.text, depth + 1);
  if ('error' in v) return text(v.error);
  return null;
};
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(workerData.file);
  const sheets = wb.worksheets.slice(0, L.sheets).map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= L.rows) return;
      const cells = [];
      const n = Math.min(row.cellCount, L.cols);
      for (let c = 1; c <= n; c++) {
        const cell = row.findCell(c);
        cells.push(cell ? value(cell.value, 0) : null);
      }
      rows.push(cells);
    });
    return { name: text(ws.name), rows };
  });
  parentPort.postMessage({ sheets });
})().catch(() => parentPort.postMessage({ failed: true }));
`;

const exceljsPath = createRequire(import.meta.url).resolve('exceljs');

function parse(buf: Buffer): Promise<XlsxContent> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, {
      eval: true,
      env: {},
      execArgv: [],
      workerData: {
        file: buf,
        exceljs: exceljsPath,
        limits: { sheets: MAX_SHEETS, rows: MAX_ROWS, cols: MAX_COLS, cellChars: MAX_CELL_CHARS, totalChars: MAX_TOTAL_CHARS },
      },
      resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    });
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(tooLarge())), OPEN_TIMEOUT_MS);
    worker.once('message', (m: XlsxContent | { failed: true }) =>
      finish(() => ('failed' in m ? reject(new Error('Excel dosyası okunamadı')) : resolve(m))),
    );
    worker.once('error', (err) => finish(() => reject((err as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooLarge() : err)));
    worker.once('exit', () => finish(() => reject(new Error('Excel dosyası okunamadı'))));
  });
}

let running = 0;
const waiting: (() => void)[] = [];

/** Yüklenen .xlsx dosyasını süre, bellek ve boyut sınırıyla okur. Bozuk dosyada hata, sınır aşımında 413 verir. */
export async function openXlsx(buf: Buffer): Promise<XlsxContent> {
  await openOfficeZip(buf);
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r));
  else running++;
  try {
    return await parse(buf);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
