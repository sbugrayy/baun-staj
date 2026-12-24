/**
 * Excel'in (Türkçe, ayraç ;) açacağı CSV hücresi. Öğrencinin yazdığı metin =, +, - ya da @ ile başlarsa Excel onu
 * formül olarak çalıştırır; başına ' konarak düz metin kalması sağlanır.
 */
export function csvCell(v: string | number | boolean | null | undefined): string {
  let s = v == null ? '' : String(v);
  if (typeof v === 'string' && /^\s*[=+\-@]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
