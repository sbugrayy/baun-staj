export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = 'Kayıt') => new HttpError(404, `${what} bulunamadı`);
export const forbidden = () => new HttpError(403, 'Bu işlem için yetkiniz yok');
