import { trDate } from '@baun-staj/shared';
import { useEffect, useState } from 'react';
import { api } from '../api';

interface CalEvent {
  academicYear: string;
  kind: string;
  title: string;
  start: string;
  end: string;
}

const STAJ_KINDS = ['staj_basvuru_yaz', 'staj_yaz_donemi', 'staj_basvuru_donem_ici'];
const SOURCE = 'https://ceng.balikesir.edu.tr/staj';

const TEMPLATES = [
  { code: 'EK-1', title: 'Zorunlu Staj Kabul Formu (Yaz)', doc: 'KDYS.FR.0296', when: 'Yaz döneminde yapılan her staj için.' },
  { code: 'EK-1A', title: 'Zorunlu Staj Kabul Formu (Dönem İçi)', doc: 'KDYS.FR.0297', when: 'Güz/bahar yarıyılı içinde yapılan staj için.' },
  { code: 'EK-2', title: 'İşsizlik Fonu Katkısı Öğrenci ve İşveren Bilgi Formu', doc: 'KDYS.FR.0298', when: 'Yalnızca ücretli stajda (kamu kurumları hariç).' },
  { code: 'EK-3', title: 'Staj ve İşsizlik Fonu Katkı Listesi (xlsx)', doc: 'Excel', when: 'Her başvuruda; şablonun sütunlarını bozmadan doldurun.' },
  { code: 'Transkript', title: 'OBS Transkripti (e-imzalı)', doc: 'OBS', when: 'Dönem içi stajda devam zorunluluğu olmadığını göstermek için.' },
  { code: 'Defter', title: 'Staj Defteri', doc: '—', when: 'Staj bitince her gün tarihli, her sayfası staj sorumlusunca imzalı ve kaşeli; başvuru sayfasından tek PDF (taranmış ya da telefonla çekilmiş olabilir) olarak yüklenir. Son teslim: staj bitişinden sonraki ilk 31 Ekim.' },
  { code: 'Sicil', title: 'Staj Sicil Fişi', doc: '—', when: 'İşyeri doldurur, kapalı zarfa koyup kaşeler. Öğrenci zarfı açmadan staj komisyonuna teslim eder; sisteme komisyon yükler.' },
];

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
        <a className="btn" href={SOURCE} target="_blank" rel="noreferrer">
          Bölüm staj sayfası
        </a>
      </div>
      <p className="muted">
        Formların güncel sürümleri bölümün staj sayfasından indirilir. Ön kontrol, formun başlığındaki doküman numarasının güncel olup
        olmadığına bakar; eski şablonla doldurulan form geri çevrilir.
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
      <table className="table">
        <thead>
          <tr>
            <th>Evrak</th>
            <th>Doküman no</th>
            <th>Ne zaman gerekir</th>
          </tr>
        </thead>
        <tbody>
          {TEMPLATES.map((t) => (
            <tr key={t.code}>
              <td>
                <strong>{t.code}</strong>
                <small className="muted block">{t.title}</small>
              </td>
              <td>{t.doc}</td>
              <td>{t.when}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
