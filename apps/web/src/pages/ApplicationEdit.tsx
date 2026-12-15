import { type ApplicationForm, GUN_ADLARI, gunAdi, isValidIso, trDate } from '@baun-staj/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../api';
import { useSession } from '../session';

type FormState = Omit<ApplicationForm, 'declaredDays'> & { declaredDays: number | '' };

interface Preview {
  end: string;
  count: number;
  skippedHolidays: { date: string; name: string }[];
}

const KVKK_TEXT =
  'Başvurum kapsamında paylaştığım kimlik, iletişim ve staj bilgilerimin; staj başvurusunun değerlendirilmesi, ' +
  'yapay zekâ destekli evrak ön kontrolü, SGK işlemleri için Fakülte Staj Bürosuna iletilmesi ve staj sürecinin ' +
  'yürütülmesi amacıyla Balıkesir Üniversitesi tarafından 6698 sayılı KVKK kapsamında işlenmesine açık rıza veriyorum.';

export function ApplicationEdit() {
  const { id } = useParams();
  const { user } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState<FormState>({
    fullName: user!.fullName,
    birthDate: '',
    nationalId: '',
    studentNo: user!.studentNo ?? '',
    phone: '',
    email: user!.email,
    internshipNo: 'I',
    internshipType: 'yaz',
    isPaid: false,
    saturdayIncluded: false,
    selectedWeekdays: [1, 2, 3],
    startDate: '',
    endDate: '',
    declaredDays: 20,
    companyName: '',
    isPublicInstitution: false,
    isAbroad: false,
  });
  const [kvkk, setKvkk] = useState(!!id);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.get<{ form: ApplicationForm }>(`/api/applications/${id}`).then((a) => setForm({ ...a.form, selectedWeekdays: a.form.selectedWeekdays ?? [1, 2, 3] }));
  }, [id]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  const weekdaysParam = form.internshipType === 'donem_ici' ? `&weekdays=${(form.selectedWeekdays ?? []).join(',')}` : '';

  // Tarihler değiştikçe iş günü önizlemesi
  useEffect(() => {
    if (!isValidIso(form.startDate) || !isValidIso(form.endDate) || form.endDate < form.startDate) return setPreview(null);
    const t = setTimeout(() => {
      api
        .get<Preview>(`/api/meta/workdays?start=${form.startDate}&end=${form.endDate}&saturday=${form.saturdayIncluded}${weekdaysParam}`)
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
  }, [form.startDate, form.endDate, form.saturdayIncluded, weekdaysParam]);

  const suggestEnd = async () => {
    if (!isValidIso(form.startDate) || !form.declaredDays) return;
    const p = await api.get<Preview>(
      `/api/meta/workdays?start=${form.startDate}&days=${form.declaredDays}&saturday=${form.saturdayIncluded}${weekdaysParam}`,
    );
    set('endDate', p.end);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    const payload = {
      ...form,
      declaredDays: Number(form.declaredDays),
      selectedWeekdays: form.internshipType === 'donem_ici' ? form.selectedWeekdays : undefined,
    };
    try {
      if (id) {
        await api.put(`/api/applications/${id}`, { form: payload });
        navigate(`/basvurular/${id}`);
      } else {
        const r = await api.post<{ id: string }>('/api/applications', { form: payload, kvkkConsent: kvkk });
        navigate(`/basvurular/${r.id}`);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleDay = (d: number) =>
    set('selectedWeekdays', (form.selectedWeekdays ?? []).includes(d) ? form.selectedWeekdays!.filter((x) => x !== d) : [...(form.selectedWeekdays ?? []), d].sort());

  return (
    <section>
      <div className="page-head">
        <h1>{id ? 'Başvuruyu düzenle' : 'Yeni staj başvurusu'}</h1>
      </div>
      <form className="card form" onSubmit={submit}>
        <fieldset>
          <legend>Öğrenci bilgileri</legend>
          <div className="grid">
            <label>
              Ad soyad
              <input value={form.fullName} onChange={(e) => set('fullName', e.target.value)} required />
            </label>
            <label>
              Öğrenci numarası
              <input value={form.studentNo} onChange={(e) => set('studentNo', e.target.value)} required />
            </label>
            <label>
              T.C. Kimlik No
              <input value={form.nationalId} onChange={(e) => set('nationalId', e.target.value)} inputMode="numeric" maxLength={11} required />
            </label>
            <label>
              Doğum tarihi
              <input type="date" value={form.birthDate} onChange={(e) => set('birthDate', e.target.value)} required />
            </label>
            <label>
              Cep telefonu
              <input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="05XX XXX XX XX" required />
            </label>
            <label>
              E-posta
              <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} required />
            </label>
          </div>
        </fieldset>

        <fieldset>
          <legend>Staj bilgileri</legend>
          <div className="grid">
            <label>
              Staj
              <select value={form.internshipNo} onChange={(e) => set('internshipNo', e.target.value as 'I' | 'II')}>
                <option value="I">Staj-I</option>
                <option value="II">Staj-II</option>
              </select>
            </label>
            <label>
              Staj türü
              <select value={form.internshipType} onChange={(e) => set('internshipType', e.target.value as 'yaz' | 'donem_ici')}>
                <option value="yaz">Yaz stajı (EK-1)</option>
                <option value="donem_ici">Dönem içi staj (EK-1A)</option>
              </select>
            </label>
            <label className="span2">
              İşyeri adı
              <input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} required />
            </label>
            <label>
              Başlangıç (Pazartesi)
              <input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} required />
              {isValidIso(form.startDate) && <small className={gunAdi(form.startDate) === 'Pazartesi' ? 'muted' : 'warn'}>{gunAdi(form.startDate)}</small>}
            </label>
            <label>
              Gün sayısı
              <input type="number" min={1} max={20} value={form.declaredDays} onChange={(e) => set('declaredDays', e.target.value === '' ? '' : Number(e.target.value))} required />
            </label>
            <label>
              Bitiş
              <input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} required />
              <button type="button" className="link" onClick={suggestEnd}>
                Gün sayısına göre hesapla
              </button>
            </label>
          </div>
          {form.internshipType === 'donem_ici' && (
            <div className="weekdays">
              <span>Staj günleri (en az 3):</span>
              {[1, 2, 3, 4, 5, 6].map((d) => (
                <label key={d} className="check">
                  <input type="checkbox" checked={(form.selectedWeekdays ?? []).includes(d)} onChange={() => toggleDay(d)} />
                  {GUN_ADLARI[d]}
                </label>
              ))}
            </div>
          )}
          <div className="checks">
            <label className="check">
              <input type="checkbox" checked={form.saturdayIncluded} onChange={(e) => set('saturdayIncluded', e.target.checked)} />
              İşyeri Cumartesi çalışıyor, Cumartesi günleri staja dahil
            </label>
            <label className="check">
              <input type="checkbox" checked={form.isPaid} onChange={(e) => set('isPaid', e.target.checked)} />
              Stajda ücret alacağım (EK-2 gerekir)
            </label>
            <label className="check">
              <input type="checkbox" checked={form.isPublicInstitution} onChange={(e) => set('isPublicInstitution', e.target.checked)} />
              İşyeri bir kamu kurumu
            </label>
            <label className="check">
              <input type="checkbox" checked={form.isAbroad} onChange={(e) => set('isAbroad', e.target.checked)} />
              Staj yurt dışında
            </label>
          </div>
          {preview && (
            <p className={`preview ${preview.count === Number(form.declaredDays) ? 'ok' : 'bad'}`}>
              {trDate(form.startDate)} – {trDate(form.endDate)} arasında <strong>{preview.count} iş günü</strong> var.
              {preview.skippedHolidays.length > 0 && <> Sayılmayan resmi tatiller: {preview.skippedHolidays.map((h) => `${trDate(h.date)} ${h.name}`).join(', ')}.</>}
              {preview.count !== Number(form.declaredDays) && <> Beyan ettiğiniz gün sayısıyla ({form.declaredDays}) uyuşmuyor.</>}
            </p>
          )}
        </fieldset>

        {!id && (
          <fieldset>
            <legend>Kişisel verilerin korunması</legend>
            <p className="kvkk">{KVKK_TEXT}</p>
            <label className="check">
              <input type="checkbox" checked={kvkk} onChange={(e) => setKvkk(e.target.checked)} required />
              Okudum, açık rıza veriyorum.
            </label>
          </fieldset>
        )}

        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="btn primary" disabled={saving}>
            {id ? 'Kaydet' : 'Devam et: belgeleri yükle'}
          </button>
        </div>
      </form>
    </section>
  );
}
