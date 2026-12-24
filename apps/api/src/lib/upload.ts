import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';
import { HttpError } from './http.js';

/** İstekteki tek dosyayı belleğe okur. Dosya yoksa 400, sınırı aşarsa 413 (sınırı söyleyen Türkçe hata) verir. */
export async function readUpload(req: FastifyRequest, maxMb: number): Promise<{ buf: Buffer; filename: string; fields: MultipartFile['fields'] }> {
  if (!req.isMultipart()) throw new HttpError(400, 'Dosya gönderilmedi');
  const file = await req.file({ limits: { fileSize: maxMb * 1024 * 1024, files: 1 } });
  if (!file) throw new HttpError(400, 'Dosya gönderilmedi');
  try {
    return { buf: await file.toBuffer(), filename: file.filename, fields: file.fields };
  } catch (err) {
    if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new HttpError(413, `Dosya çok büyük; en fazla ${maxMb} MB olabilir`);
    throw err;
  }
}
