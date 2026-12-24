import { createReadStream } from 'node:fs';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './http.js';

/** Diskte bulunmayan kayıtlı dosya için kullanıcıya gösterilen metin. */
export const LOST_FILE = (what: string) => `${what} dosyası sunucuda bulunamadı. Dosyanın yeniden yüklenmesi gerekiyor.`;

/**
 * Yüklenen dosyayı yazar, sonra kaydını `save` ile açar. Kayıt açılamazsa (ör. başvuru bu arada silindi)
 * dosya diskte sahipsiz kalmasın diye geri silinir.
 */
export async function storeFile<T>(file: string, buf: Buffer, save: () => Promise<T>): Promise<T> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buf);
  try {
    return await save();
  } catch (err) {
    await rm(file, { force: true });
    throw err;
  }
}

/** Dosya diskte var mı (okunabilir mi). */
export async function fileExists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Kayıtlı dosyanın okuma akışı. Veritabanında kaydı olup diskte bulunmayan dosya (silinmiş,
 * taşınmış ya da başka bir depolama klasörüne yazılmış) için anlaşılır bir 404 verir; doğrudan
 * createReadStream verilince Fastify yalnız "invalid payload type" diye 500 dönüyordu.
 */
export async function storedFileStream(file: string, what = 'Belge') {
  if (!(await fileExists(file))) throw new HttpError(404, LOST_FILE(what));
  return createReadStream(file);
}
