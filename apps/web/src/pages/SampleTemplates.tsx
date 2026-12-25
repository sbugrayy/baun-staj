import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, errorText } from '../api';
import { DataTable } from '../components/DataTable';

type SampleKind = 'ek1' | 'ek1a' | 'ek3' | 'defter' | 'sicil' | 'diger';

interface TemplateField {
  label: string;
  sample: string;
}

interface TemplateStructure {
  title: string;
  headings: string[];
  fields: TemplateField[];
  paragraphs: string[];
}

interface SampleTemplateItem {
  id: string;
  kind: SampleKind;
  title: string;
  fieldCount: number;
  piiRemoved: number;
  guardReplaced: number;
  hasScanned: boolean;
  createdAt: string;
  createdBy: string;
}

interface SampleTemplateDetail extends SampleTemplateItem {
  structure: TemplateStructure;
}

const KIND_OPTIONS: { value: SampleKind; label: string }[] = [
  { value: 'defter', label: 'Staj defteri' },
  { value: 'sicil', label: 'Sicil fişi' },
  { value: 'ek1', label: 'EK-1 (yaz)' },
  { value: 'ek1a', label: 'EK-1A (dönem içi)' },
  { value: 'ek3', label: 'EK-3 listesi' },
  { value: 'diger', label: 'Diğer' },
];

const KIND_LABELS: Record<SampleKind, string> = {
  defter: 'Staj defteri',
  sicil: 'Sicil fişi',
  ek1: 'EK-1 (yaz)',
  ek1a: 'EK-1A (dönem içi)',
  ek3: 'EK-3 listesi',
  diger: 'Diğer',
};

export function SampleTemplates() {
  const [items, setItems] = useState<SampleTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<SampleKind>('defter');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [details, setDetails] = useState<Record<string, TemplateStructure>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api.get<SampleTemplateItem[]>('/api/sample-templates');
      setItems(list);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setErr('Yüklenecek bir PDF, DOCX veya XLSX dosyası seçin.');
      return;
    }
    setUploading(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file);
      const created = await api.post<SampleTemplateDetail>('/api/sample-templates', fd);
      setDetails((prev) => ({ ...prev, [created.id]: created.structure }));
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setUploading(false);
    }
  };

  const toggleFields = async (id: string) => {
    const next = !openIds[id];
    setOpenIds((prev) => ({ ...prev, [id]: next }));
    if (next && !details[id]) {
      setLoadingDetailId(id);
      setErr(null);
      try {
        const d = await api.get<SampleTemplateDetail>(`/api/sample-templates/${id}`);
        setDetails((prev) => ({ ...prev, [id]: d.structure }));
      } catch (ex) {
        setErr(errorText(ex));
        setOpenIds((prev) => ({ ...prev, [id]: false }));
      } finally {
        setLoadingDetailId(null);
      }
    }
  };

  const onDelete = async (item: SampleTemplateItem) => {
    if (!confirm(`"${item.title}" şablonu ve üretilen sahte PDF silinsin mi?`)) return;
    setBusyId(item.id);
    setErr(null);
    try {
      await api.del(`/api/sample-templates/${item.id}`);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Örnek belgeler</h1>
          <p className="muted">
            Yüklediğiniz belge saklanmaz. Sistem kişisel bilgileri ayıklar, yalnız belgenin yapısını ve bundan üretilen sahte örneği tutar.
          </p>
        </div>
      </div>

      {err && <p className="error">{err}</p>}

      <div className="card">
        <h2>Yeni örnek belge yükle</h2>
        <form onSubmit={onUpload}>
          <div className="grid">
            <label>
              Belge türü
              <select value={kind} disabled={uploading} onChange={(e) => setKind(e.target.value as SampleKind)}>
                {KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="span2">
              Belge dosyası (PDF, DOCX veya XLSX · en çok 20 MB)
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={uploading}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={uploading || !file}>
              {uploading ? 'İşleniyor…' : 'Yükle ve sahte örnek üret'}
            </button>
          </div>
        </form>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Üretilen sahte örnekler</h2>
        </div>
        {loading ? (
          <p className="muted">Yükleniyor…</p>
        ) : items.length === 0 ? (
          <div className="empty">Henüz örnek belge şablonu eklenmedi.</div>
        ) : (
          <ul className="notes">
            {items.map((item) => {
              const isOpen = !!openIds[item.id];
              const structure = details[item.id];
              return (
                <li key={item.id}>
                  <div className="card-head">
                    <div>
                      <strong>{item.title}</strong>{' '}
                      <span className="pill">{KIND_LABELS[item.kind]}</span>
                      <div className="muted small-print">
                        {item.fieldCount} alan · {item.piiRemoved} kişisel bilgi ayıklandı
                        {item.guardReplaced > 0 ? ` · ${item.guardReplaced} ek koruma` : ''} ·{' '}
                        {new Date(item.createdAt).toLocaleDateString('tr-TR')} ({item.createdBy})
                      </div>
                    </div>
                    <div className="row-actions">
                      <a className="btn small" href={`/api/sample-templates/${item.id}/file?variant=dijital`}>
                        Dijital örnek
                      </a>
                      {item.hasScanned && (
                        <a className="btn small" href={`/api/sample-templates/${item.id}/file?variant=taranmis`}>
                          Taranmış örnek
                        </a>
                      )}
                      <button type="button" className="btn small" onClick={() => void toggleFields(item.id)}>
                        {isOpen ? 'Alanları gizle' : 'Alanları göster'}
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        disabled={busyId === item.id}
                        onClick={() => void onDelete(item)}
                      >
                        Sil
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="sub-card">
                      {loadingDetailId === item.id && !structure ? (
                        <p className="muted">Yükleniyor…</p>
                      ) : !structure || structure.fields.length === 0 ? (
                        <p className="muted">Çıkarılan form alanı bulunamadı.</p>
                      ) : (
                        <DataTable>
                          <thead>
                            <tr>
                              <th>Etiket</th>
                              <th>Sahte değer</th>
                            </tr>
                          </thead>
                          <tbody>
                            {structure.fields.map((f, idx) => (
                              <tr key={`${f.label}-${idx}`}>
                                <td>{f.label}</td>
                                <td>{f.sample}</td>
                              </tr>
                            ))}
                          </tbody>
                        </DataTable>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
