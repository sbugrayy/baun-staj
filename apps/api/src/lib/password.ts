import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// OWASP'ın scrypt önerilerinden biri: N=2^15, r=8, p=3 (~32 MB bellek). Değerler özetin içinde de durur;
// ileride artırılırsa eski özetler çalışmaya devam eder.
const N = 2 ** 15;
const R = 8;
const P = 3;
const KEY_LEN = 32;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

function derive(password: string, salt: Buffer, n: number, r: number, p: number, len: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    // NFKC: aynı Türkçe harf farklı klavyelerde farklı kod noktalarıyla gelebilir
    scrypt(password.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: 256 * n * r }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_LEN);
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

let dummy: Promise<string> | undefined;

/** Özet yoksa da aynı süre harcanır: yanıt süresinden hangi e-postanın kayıtlı olduğu anlaşılmasın. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const hash = stored ?? (await (dummy ??= hashPassword(randomBytes(16).toString('hex'))));
  const [, n, r, p, salt, key] = hash.split('$');
  const expected = Buffer.from(key!, 'base64');
  const actual = await derive(password, Buffer.from(salt!, 'base64'), Number(n), Number(r), Number(p), expected.length);
  return timingSafeEqual(actual, expected) && stored !== null;
}

/** Parola uygunsa null, değilse nedeni. */
export function passwordProblem(password: string, user: { email: string; studentNo: string | null }): string | null {
  if (password.length < PASSWORD_MIN) return `Parola en az ${PASSWORD_MIN} karakter olmalı`;
  if (password.length > PASSWORD_MAX) return `Parola en çok ${PASSWORD_MAX} karakter olabilir`;
  if (new Set(password).size < 5) return 'Parola çok basit; daha farklı karakterler kullanın';
  const p = password.toLowerCase();
  const local = user.email.split('@')[0]!.toLowerCase();
  if ((local.length >= 4 && p.includes(local)) || (user.studentNo && p.includes(user.studentNo))) {
    return 'Parola e-posta adresinizi ya da öğrenci numaranızı içermemeli';
  }
  if (/^(0?123456789\d*|q?wertyuiop\w*|qwerty\w*|parola\d*|password\d*|sifre\d*|şifre\d*)$/.test(p)) return 'Bu parola çok yaygın; başka bir parola seçin';
  return null;
}

/** Oturum ve parola bağlantısı anahtarı: 256 bit rastgele. Veritabanına yalnız özeti yazılır. */
export const newToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): Buffer => createHash('sha256').update(token).digest();
