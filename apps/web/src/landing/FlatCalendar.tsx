import type { CalendarDay } from './internship-calendar';

const HEAD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

/** 3B sahne yokken (WebGL yok, hareket azaltılmış ya da paket henüz inmedi) görünen düz takvim. */
export function FlatCalendar({ days }: { days: CalendarDay[] }) {
  return (
    <div className="flat-cal" aria-hidden="true">
      {HEAD.map((h) => (
        <span key={h} className="flat-head">
          {h}
        </span>
      ))}
      {days.map((d) => (
        <span key={d.date} className={`flat-day k-${d.kind}`}>
          <b>{Number(d.date.slice(8))}</b>
          <small>{d.kind === 'is' ? `${d.nth}. gün` : d.kind === 'tatil' ? 'tatil' : ''}</small>
        </span>
      ))}
    </div>
  );
}
