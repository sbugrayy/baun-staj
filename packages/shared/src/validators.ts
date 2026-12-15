/** T.C. Kimlik No sağlama algoritması. */
export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const d = value.split('').map(Number);
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  if (d10 !== d[9]) return false;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d11 === d[10];
}

/** Yabancı kimlik no: 99 ile başlayan 11 hane, TCKN sağlamasını da geçer. */
export function isValidForeignId(value: string): boolean {
  return value.startsWith('99') && isValidTckn(value);
}

/** Türkiye cep telefonu: 05XX XXX XX XX (boşluk/tire serbest). Normalize edilmiş halini döndürür. */
export function normalizeTrMobile(value: string): string | null {
  let digits = value.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+90')) digits = '0' + digits.slice(3);
  else if (digits.startsWith('90') && digits.length === 12) digits = '0' + digits.slice(2);
  else if (digits.length === 10 && digits.startsWith('5')) digits = '0' + digits;
  return /^05\d{9}$/.test(digits) ? digits : null;
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** IBAN mod-97 (TR: 26 karakter). */
export function isValidIban(value: string): boolean {
  const iban = value.replace(/\s/g, '').toUpperCase();
  if (!/^TR\d{24}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of numeric) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}

/** Vergi Kimlik No (10 hane) sağlama algoritması. */
export function isValidVkn(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  const d = value.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (d[i]! + 9 - i) % 10;
    let v = (tmp * 2 ** (9 - i)) % 9;
    if (tmp !== 0 && v === 0) v = 9;
    sum += v;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}
