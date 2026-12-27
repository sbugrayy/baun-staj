import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Aracın kullanabileceği bellek (KB) ve yazabileceği tek dosyanın boyutu (512 baytlık blok, ~400 MB). */
const MEMORY_KB = 1024 * 1024;
const FILE_BLOCKS = 800_000;

export interface PopplerOptions {
  timeout: number;
  maxBuffer?: number;
}

/** Yüklenen PDF'lerde çalışan poppler araçlarını (pdfinfo, pdftoppm, pdftotext, pdfimages) kaynak sınırıyla çalıştırır. */
export function runPoppler(cmd: string, args: string[], opts: PopplerOptions): Promise<{ stdout: string; stderr: string }> {
  // ulimit yalnız Linux'ta güvenilir; geliştirme makinesinde (Windows, macOS) araç doğrudan çalışır
  if (process.platform !== 'linux') return run(cmd, args, opts);
  return run('sh', ['-c', `ulimit -v ${MEMORY_KB}; ulimit -f ${FILE_BLOCKS}; exec "$@"`, 'sh', cmd, ...args], opts);
}

export type PageSizes = Map<number, { w: number; h: number }>;

/** `pdfinfo -f -l` çıktısındaki sayfa ölçüleri (punto). */
export function parsePageSizes(info: string): PageSizes {
  const sizes: PageSizes = new Map();
  for (const m of info.matchAll(/^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts/gm)) {
    sizes.set(Number(m[1]), { w: Number(m[2]), h: Number(m[3]) });
  }
  return sizes;
}
