import { type ReactNode, useLayoutEffect, useRef } from 'react';

/**
 * Tablo; dar ekranda her satır bir karta dönüşür. Hücre etiketleri başlık satırından okunur, böylece sayfalar yalnız normal
 * tablo yazar. Kart görünümü display değiştirdiği için ekran okuyucuya tablo rolleri ayrıca verilir.
 */
export function DataTable({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  // Bağımlılık yok: satırlar değiştikçe yeni hücreler de etiketlensin
  useLayoutEffect(() => {
    const table = ref.current!;
    const labels = [...table.querySelectorAll('thead th')].map((th) => {
      th.setAttribute('role', 'columnheader');
      return th.textContent?.trim() ?? '';
    });
    table.querySelectorAll('thead, tbody').forEach((g) => g.setAttribute('role', 'rowgroup'));
    table.querySelectorAll('tr').forEach((tr) => tr.setAttribute('role', 'row'));
    table.querySelectorAll('tbody tr').forEach((tr) =>
      [...tr.children].forEach((td, i) => {
        td.setAttribute('role', 'cell');
        if (labels[i]) td.setAttribute('data-label', labels[i]);
      }),
    );
  });
  return (
    <table className="table" role="table" ref={ref}>
      {children}
    </table>
  );
}
