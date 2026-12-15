const SOURCE = 'https://ceng.balikesir.edu.tr/staj';

const TEMPLATES = [
  { code: 'EK-1', title: 'Zorunlu Staj Kabul Formu (Yaz)', doc: 'KDYS.FR.0296', when: 'Yaz döneminde yapılan her staj için.' },
  { code: 'EK-1A', title: 'Zorunlu Staj Kabul Formu (Dönem İçi)', doc: 'KDYS.FR.0297', when: 'Güz/bahar yarıyılı içinde yapılan staj için.' },
  { code: 'EK-2', title: 'İşsizlik Fonu Katkısı Öğrenci ve İşveren Bilgi Formu', doc: 'KDYS.FR.0298', when: 'Yalnızca ücretli stajda (kamu kurumları hariç).' },
  { code: 'EK-3', title: 'Staj ve İşsizlik Fonu Katkı Listesi (xlsx)', doc: 'Excel', when: 'Her başvuruda; şablonun sütunlarını bozmadan doldurun.' },
  { code: 'Transkript', title: 'OBS Transkripti (e-imzalı)', doc: 'OBS', when: 'Dönem içi stajda devam zorunluluğu olmadığını göstermek için.' },
  { code: 'Defter', title: 'Staj Defteri', doc: '—', when: 'Staj bitince PDF olarak yüklenir.' },
  { code: 'Sicil', title: 'Staj Sicil Fişi', doc: '—', when: 'İşyeri tarafından kapalı zarfla gönderilir.' },
];

export function Documents() {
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
