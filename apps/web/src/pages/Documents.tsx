import { EVRAK, EVRAK_CHECKED_AT, EVRAK_GROUP_LABELS, EVRAK_SOURCE_URL, type EvrakGroup, type EvrakItem, trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { DataTable } from '../components/DataTable';

interface CalEvent {
  academicYear: string;
  kind: string;
  title: string;
  start: string;
  end: string;
}

const STAJ_KINDS = ['staj_basvuru_yaz', 'staj_yaz_donemi', 'staj_basvuru_donem_ici'];
const GROUPS: EvrakGroup[] = ['basvuru', 'staj_sonu', 'bilgi'];

const FORMAT_LABEL: Record<NonNullable<EvrakItem['format']>, string> = {
  pdf: 'PDF',
  docx: 'Word',
  xlsx: 'Excel',
  kdys: 'Form listesi',
  form: 'Form',
  sayfa: 'Sayfa',
};

function DownloadLink({ item }: { item: EvrakItem }) {
  if (!item.url) return <span className="muted">{item.code === 'Transkript' ? 'OBS’den alınır' : '—'}</span>;
  return (
    <a href={item.url} target="_blank" rel="noreferrer">
      {FORMAT_LABEL[item.format ?? 'sayfa']}
      {item.format === 'kdys' && <small className="muted">{item.docNo} ile arayın</small>}
    </a>
  );
}

export function Documents() {
  const [events, setEvents] = useState<CalEvent[]>([]);
  useEffect(() => {
    api
      .get<CalEvent[]>('/api/meta/calendar')
      .then((e) => setEvents(e.filter((x) => STAJ_KINDS.includes(x.kind))))
      .catch(() => {});
  }, []);
  const years = [...new Set(events.map((e) => e.academicYear))].sort().reverse();

  return (
    <section>
      <div className="page-head">
        <h1>Staj evrakı</h1>
        <a className="btn" href={EVRAK_SOURCE_URL} target="_blank" rel="noreferrer">
          Bölüm staj sayfası
        </a>
      </div>
      <p className="muted">
        EK-1, EK-1A ve EK-2 üniversitenin Kalite Doküman Yönetim Sistemi’nde (KDYS) yayımlanır: “Form listesi” bağlantısını açıp doküman
        numarasıyla arayın. Ön kontrol, yüklediğiniz formun başlığındaki doküman numarasının güncel olup olmadığına bakar; eski şablonla
        doldurulan form geri çevrilir.
      </p>
      {years.length > 0 && (
        <div className="card">
          <h2>Staj takvimi</h2>
          <p className="muted">Akademik takvimden hesaplanan ve staj komisyonunca onaylanan tarihler.</p>
          {years.slice(0, 1).map((y) => (
            <ul key={y} className="staj-takvim">
              {events
                .filter((e) => e.academicYear === y)
                .map((e) => (
                  <li key={e.kind + e.start}>
                    <strong>{e.title}:</strong> {trDate(e.start)} – {trDate(e.end)}
                  </li>
                ))}
              <li className="muted">{y} akademik yılı. Yaz öğretimine kayıtlıysanız yaz öğretimi süresince staj yapamazsınız.</li>
            </ul>
          ))}
        </div>
      )}
      {GROUPS.map((g) => (
        <div key={g} className="evrak-group">
          <h2>{EVRAK_GROUP_LABELS[g]}</h2>
          <DataTable>
            <thead>
              <tr>
                <th>Evrak</th>
                <th>Doküman no</th>
                <th>Ne zaman gerekir</th>
                <th>İndir</th>
              </tr>
            </thead>
            <tbody>
              {EVRAK.filter((t) => t.group === g).map((t) => (
                <tr key={t.code}>
                  <td>
                    <strong>{t.code}</strong>
                    <small className="muted block">{t.title}</small>
                  </td>
                  <td>{t.docNo ?? '—'}</td>
                  <td>{t.when}</td>
                  <td className="evrak-dl">
                    <DownloadLink item={t} />
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </div>
      ))}
      <p className="muted small-print">
        Bağlantılar bölümün staj sayfasından alındı ({trDate(EVRAK_CHECKED_AT)}). Açılmayan bir bağlantı olursa{' '}
        <a href={EVRAK_SOURCE_URL} target="_blank" rel="noreferrer">
          bölüm staj sayfasına
        </a>{' '}
        bakın.
      </p>
    </section>
  );
}
