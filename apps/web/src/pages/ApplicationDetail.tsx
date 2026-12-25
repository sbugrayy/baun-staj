import {
  type ApplicationForm,
  type ApplicationStatus,
  type CheckReport,
  DOCUMENT_LABELS,
  type DocumentKind,
  type Finding,
  trDate,
} from '@baun-staj/shared';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorText } from '../api';
import { ProcessTrack } from '../components/ProcessTrack';
import { StatusPill } from '../components/StatusPill';
import { useSession } from '../session';
import { LogbookSection } from './LogbookSection';

interface Detail {
  id: string;
  status: ApplicationStatus;
  form: ApplicationForm;
  insistReason: string | null;
  student: { fullName: string; studentNo: string; email: string };
  documents: { kind: DocumentKind; originalName: string; sizeBytes: number; uploadedAt: string }[];
  lastCheck: CheckReport | null;
  checkRequestedAt: string | null;
  checkError: string | null;
  events: { type: string; note: string | null; createdAt: string; actorName: string | null }[];
  editable: boolean;
  canDelete: boolean;
  canWithdraw: boolean;
  bureauDispatch: { id: string; status: string; sentAt: string | null } | null;
  signedEk1: { originalName: string; mimeType: string; sizeBytes: number; uploadedAt: string } | null;
}

export const EVENT_LABELS: Record<string, string> = {
  olusturuldu: 'Başvuru oluşturuldu',
  geri_cekildi: 'Öğrenci başvurusunu geri çekti',
  guncellendi: 'Bilgiler güncellendi',
  belge_yuklendi: 'Belge yüklendi',
  on_kontrole_gonderildi: 'Ön kontrole gönderildi',
  on_kontrol_hatasi: 'Ön kontrol tamamlanamadı',
  on_kontrol_gecti: 'Ön kontrolden geçti, komisyona iletildi',
  on_kontrol_geri_cevirdi: 'Ön kontrolde geri çevrildi',
  israr_edildi: 'Öğrenci gerekçe yazarak komisyona gönderdi',
  komisyon_onayla: 'Komisyon onayladı',
  komisyon_reddet: 'Komisyon reddetti',
  komisyon_duzeltme: 'Komisyon düzeltme istedi',
  staj_burosuna_iletildi: 'EK-1 ve EK-3 bilgileri staj bürosuna iletildi',
  defter_yuklendi: 'Staj defteri yüklendi',
  defter_kabul: 'Komisyon staj defterini kabul etti',
  defter_duzeltme: 'Komisyon defterde düzeltme istedi',
  defter_ret: 'Komisyon staj defterini reddetti',
  sicil_fisi_alindi: 'Sicil fişi komisyona teslim edildi, arşivlendi',
  defter_suresi_uzatildi: 'Komisyon defter süresini uzattı',
  defter_uzatmasi_kaldirildi: 'Defter süre uzatması kaldırıldı',
  sicil_fisi_silindi: 'Sicil fişi arşivden kaldırıldı',
  imzali_ek1_yuklendi: 'Staj bürosu imzalı EK-1 formunu yükledi',
  imzali_ek1_epostasi: 'Öğrenciye imzalı EK-1 e-postası',
};

function requiredDocs(f: ApplicationForm): DocumentKind[] {
  const docs: DocumentKind[] = [f.internshipType === 'yaz' ? 'ek1' : 'ek1a', 'ek3'];
  if (f.isPaid && !f.isPublicInstitution) docs.push('ek2');
  if (f.internshipType === 'donem_ici') docs.push('transkript');
  return docs;
}

export function ApplicationDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const navigate = useNavigate();
  const staff = user?.role === 'komisyon' || user?.role === 'staj_burosu';
  const [a, setA] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(() => api.get<Detail>(`/api/applications/${id}`).then(setA).catch((e) => setError(errorText(e))), [id]);
  useEffect(() => {
    load();
  }, [load]);

  // Ön değerlendirme sürerken sonucu kendiliğinden göster
  const pending = a?.status === 'on_kontrolde';
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [pending, load]);

  const submit = async () => {
    setError('');
    setBusy('submit');
    try {
      await api.post(`/api/applications/${id}/submit`);
      navigate('/basvurular', {
        state: { flash: 'Başvurunuz ön değerlendirmeye alındı. Sonuç hazır olunca sistem içi bildirim ve Telegram mesajı alacaksınız; bu sayfadan ayrılabilirsiniz.' },
      });
    } catch (e) {
      setError(errorText(e));
      setBusy('');
    }
  };

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError('');
    setBusy(label);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  if (!a) return error ? <p className="error">{error}</p> : <p className="muted">Yükleniyor…</p>;
  const isOwner = user!.role === 'ogrenci';
  const docs = requiredDocs(a.form);
  const uploaded = new Map(a.documents.map((d) => [d.kind, d]));
  const extra = a.documents.filter((d) => !docs.includes(d.kind));

  return (
    <section>
      <div className="page-head detail-head">
        <div>
          <Link to="/basvurular" className="back">
            <ArrowLeft aria-hidden /> Başvurular
          </Link>
          <h1>
            Staj-{a.form.internshipNo} · {a.form.companyName}
          </h1>
        </div>
        <StatusPill key={a.status} status={a.status} />
      </div>
      <ProcessTrack status={a.status} sent={!!a.bureauDispatch?.sentAt} />
      {error && <p className="error">{error}</p>}

      <div className="two-col">
        <div className="card">
          <h2>Başvuru bilgileri</h2>
          <dl className="facts">
            <dt>Öğrenci</dt>
            <dd>
              {a.student.fullName} ({a.student.studentNo})
            </dd>
            <dt>Staj türü</dt>
            <dd>{a.form.internshipType === 'yaz' ? 'Yaz stajı' : 'Dönem içi staj'}</dd>
            <dt>Tarihler</dt>
            <dd>
              {trDate(a.form.startDate)} – {trDate(a.form.endDate)} · {a.form.declaredDays} iş günü
            </dd>
            <dt>Cumartesi</dt>
            <dd>{a.form.saturdayIncluded ? 'Dahil' : 'Dahil değil'}</dd>
            <dt>Ücret</dt>
            <dd>{a.form.isPaid ? 'Ücretli' : 'Ücretsiz'}</dd>
            <dt>İletişim</dt>
            <dd>
              {a.form.phone} · {a.form.email}
            </dd>
          </dl>
          {isOwner && a.editable && (
            <Link to={`/basvurular/${a.id}/duzenle`} className="btn">
              Bilgileri düzenle
            </Link>
          )}
        </div>

        <div className="card">
          <h2>Belgeler</h2>
          <ul className="docs">
            {[...docs, ...extra.map((d) => d.kind)].map((kind) => {
              const d = uploaded.get(kind);
              return (
                <li key={kind}>
                  <div>
                    <strong>{DOCUMENT_LABELS[kind]}</strong>
                    {d ? (
                      <a className="block" href={`/api/applications/${a.id}/documents/${kind}`} target="_blank" rel="noreferrer">
                        {d.originalName} ({Math.ceil(d.sizeBytes / 1024)} KB)
                      </a>
                    ) : (
                      <small className="block muted">{docs.includes(kind) ? 'Zorunlu, yüklenmedi' : ''}</small>
                    )}
                  </div>
                  {isOwner && a.editable && (
                    <label className="btn small">
                      {d ? 'Değiştir' : 'Yükle'}
                      <input
                        type="file"
                        hidden
                        accept={kind === 'ek3' ? '.xlsx' : '.pdf,.png,.jpg,.jpeg'}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) act('upload', () => api.upload(`/api/applications/${a.id}/documents/${kind}`, f));
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          {isOwner && a.editable && (
            <button className="btn primary wide" disabled={!!busy} onClick={submit}>
              {busy === 'submit' ? 'Gönderiliyor…' : a.status === 'on_kontrol_hatasi' ? 'Yeniden ön kontrole gönder' : 'Ön kontrole gönder'}
            </button>
          )}
        </div>
      </div>

      {a.status === 'on_kontrolde' && (
        <div className="card info-card">
          <h2>Ön değerlendirme yapılıyor</h2>
          <p>
            {isOwner ? 'Başvurunuz' : 'Başvuru'} AI ön kontrolünde
            {a.checkRequestedAt && ` (${new Date(a.checkRequestedAt).toLocaleString('tr-TR')} tarihinde gönderildi)`}. Belgeler okunurken birkaç
            dakika sürebilir.
          </p>
          {isOwner && (
            <p className="muted">Sayfadan ayrılabilirsiniz. Sonuç hazır olunca sistem içi bildirim ve Telegram'ı bağladıysanız Telegram mesajı gelir.</p>
          )}
        </div>
      )}

      {a.status === 'on_kontrol_hatasi' && (
        <div className="card warn-card">
          <h2>Ön kontrol tamamlanamadı</h2>
          <p>{a.checkError ?? 'Ön kontrol sırasında bir sorun oluştu.'}</p>
          {isOwner && <p className="muted">Başvurunuz kaydedildi. Belgelerinizi kontrol edip yeniden ön kontrole gönderebilirsiniz.</p>}
        </div>
      )}

      {a.lastCheck && a.status !== 'on_kontrolde' && <CheckResult report={a.lastCheck} owner={isOwner} />}

      {a.insistReason && (
        <div className="card warn-card">
          <h2>Öğrencinin gerekçesi</h2>
          <p>{a.insistReason}</p>
        </div>
      )}

      {isOwner && a.status === 'ai_geri_cevirdi' && (
        <div className="card">
          <h2>Bulgulara katılmıyor musunuz?</h2>
          <p className="muted">
            Ön kontrol başvuruyu kabul etmez, yalnızca olası hataları gösterir. Bulguların hatalı olduğunu düşünüyorsanız gerekçenizi yazıp
            başvurunuzu yine de komisyona gönderebilirsiniz. Son kararı komisyon verir.
          </p>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Gerekçeniz (en az 20 karakter)" />
          <button className="btn" disabled={!!busy || reason.trim().length < 20} onClick={() => act('insist', () => api.post(`/api/applications/${a.id}/insist`, { reason }))}>
            Gerekçeyle komisyona gönder
          </button>
        </div>
      )}

      {user!.role === 'komisyon' && a.status === 'komisyon_bekliyor' && (
        <div className="card">
          <h2>Komisyon kararı</h2>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Not (ret ve düzeltme için zorunlu)" />
          <div className="actions">
            <button className="btn primary" disabled={!!busy} onClick={() => act('d', () => api.post(`/api/applications/${a.id}/decision`, { decision: 'onayla', note: note || undefined }))}>
              Onayla
            </button>
            <button className="btn" disabled={!!busy} onClick={() => act('d', () => api.post(`/api/applications/${a.id}/decision`, { decision: 'duzeltme', note }))}>
              Düzeltme iste
            </button>
            <button className="btn danger" disabled={!!busy} onClick={() => act('d', () => api.post(`/api/applications/${a.id}/decision`, { decision: 'reddet', note }))}>
              Reddet
            </button>
          </div>
        </div>
      )}

      {a.status === 'komisyon_onayladi' && (
        <div className={`card ${a.bureauDispatch?.sentAt ? 'ok-card' : 'warn-card'}`}>
          <h2>Staj bürosu</h2>
          {a.bureauDispatch?.sentAt ? (
            <p>
              Onaylı EK-1 formu ve EK-3 bilgileri {new Date(a.bureauDispatch.sentAt).toLocaleString('tr-TR')} tarihinde SGK işe giriş
              işlemleri için Fakülte Staj Bürosuna iletildi.
              {staff && (
                <>
                  {' '}
                  <Link to={`/gonderimler/${a.bureauDispatch.id}`}>Gönderimi aç</Link>
                </>
              )}
            </p>
          ) : (
            <p className="muted">
              {a.bureauDispatch ? 'Staj bürosuna gönderim denendi ancak tamamlanamadı; komisyon yeniden gönderecek.' : 'Komisyon, onaylı başvuruları toplu olarak staj bürosuna gönderecek.'}
              {staff && (
                <>
                  {' '}
                  <Link to="/gonderimler">Gönderim ekranı</Link>
                </>
              )}
            </p>
          )}
          {a.bureauDispatch?.sentAt && (
            <div>
              <h3>İmzalı EK-1 formu</h3>
              {a.signedEk1 ? (
                <>
                  <a className="block" href={`/api/applications/${a.id}/signed-ek1`} target="_blank" rel="noreferrer">
                    {a.signedEk1.originalName} ({Math.ceil(a.signedEk1.sizeBytes / 1024)} KB)
                  </a>
                  <small className="block muted">{new Date(a.signedEk1.uploadedAt).toLocaleString('tr-TR')} tarihinde yüklendi</small>
                  {isOwner && <small className="block muted">Formu çıktı alıp işyerinize teslim edin.</small>}
                </>
              ) : (
                <p className="muted">Staj bürosu imzalı EK-1 formunu henüz yüklemedi.</p>
              )}
              {staff && (
                <label className="btn small">
                  {a.signedEk1 ? 'İmzalı EK-1\'i değiştir' : 'İmzalı EK-1 yükle'}
                  <input
                    type="file"
                    hidden
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) act('signed', () => api.upload(`/api/applications/${a.id}/signed-ek1`, f));
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
          )}
        </div>
      )}

      {a.status === 'komisyon_onayladi' && <LogbookSection applicationId={a.id} form={a.form} onChange={load} />}

      {(a.canDelete || a.canWithdraw) && <RemoveCard a={a} />}

      <div className="card">
        <h2>Geçmiş</h2>
        <ol className="timeline">
          {a.events.map((e, i) => (
            <li key={i}>
              <time>{new Date(e.createdAt).toLocaleString('tr-TR')}</time> {EVENT_LABELS[e.type] ?? e.type}
              {e.actorName && <span className="muted"> · {e.actorName}</span>}
              {e.note && e.type !== 'belge_yuklendi' && !(user!.role === 'ogrenci' && e.type.startsWith('sicil_')) && <div className="muted">“{e.note}”</div>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Öğrenci: komisyona ulaşmamış başvuruyu siler, ulaşmış olanı geri çeker. Komisyon: gerekçeyle kalıcı siler. */
function RemoveCard({ a }: { a: Detail }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const staff = user!.role === 'komisyon';
  const withdraw = a.canWithdraw;
  const label = withdraw ? 'Başvuruyu geri çek' : staff ? 'Başvuruyu kalıcı sil' : 'Başvuruyu sil';

  const run = async () => {
    setError('');
    setBusy(true);
    try {
      let flash = 'Başvuru ve belgeleri silindi.';
      if (withdraw) {
        await api.post(`/api/applications/${a.id}/withdraw`, { reason: reason.trim() || undefined });
        flash = 'Başvurunuz geri çekildi.';
      } else {
        const r = await api.del<{ keptDispatch?: boolean }>(`/api/applications/${a.id}`, staff ? { reason: reason.trim(), studentNo: studentNo.trim() } : undefined);
        if (r.keptDispatch) flash += ' Staj bürosuna daha önce gönderilen toplu liste, içinde başka öğrenciler de olduğu için saklandı.';
      }
      navigate('/basvurular', { state: { flash } });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h2>{label}</h2>
      <p className="muted">
        {withdraw
          ? 'Geri çekilen başvuru komisyon tarafından değerlendirilmez ve staj bürosuna gönderilmez. Bu işlem geri alınamaz; vazgeçerseniz yeni başvuru açarsınız.'
          : staff
            ? 'Başvuru; belgeleri, defteri, sicil fişi ve geçmişiyle kalıcı olarak silinir, geri alınamaz. Öğrenciye nedeniyle birlikte bildirim gider.'
            : 'Başvuru ve yüklediğiniz belgeler kalıcı olarak silinir, geri alınamaz.'}
      </p>
      {error && <p className="error">{error}</p>}
      {!open ? (
        <button className="btn danger" onClick={() => setOpen(true)}>
          {label}
        </button>
      ) : (
        <>
          {(withdraw || staff) && (
            <label>
              {withdraw ? 'Neden (isteğe bağlı)' : 'Silme nedeni'}
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
            </label>
          )}
          {staff && (
            <label>
              Onay için öğrenci numarasını yazın ({a.form.studentNo})
              <input value={studentNo} onChange={(e) => setStudentNo(e.target.value)} autoComplete="off" />
            </label>
          )}
          <div className="actions">
            <button className="btn danger" disabled={busy || (staff && (reason.trim().length < 5 || studentNo.trim() !== a.form.studentNo))} onClick={run}>
              {withdraw ? 'Evet, geri çek' : 'Evet, kalıcı sil'}
            </button>
            <button className="btn" disabled={busy} onClick={() => setOpen(false)}>
              Vazgeç
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const STATUS_TEXT: Record<Finding['status'], string> = {
  hata: 'Hata',
  gecti: 'Uygun',
  kontrol_edilemedi: 'Kontrol edilemedi',
  uygulanmaz: 'Uygulanmaz',
};

const METHOD_TEXT: Record<string, string> = {
  kural: 'kuralla',
  model: 'modelle',
  model_pdf: 'model + PDF',
  kural_model: 'kural + model',
};

const FIELD_TEXT: Record<string, string> = {
  ogrenci_no: 'Öğrenci no',
  ad_soyad: 'Ad soyad',
  tc_kimlik_no: 'Kimlik no',
  ogrenci_eposta: 'E-posta',
  ogrenci_telefon: 'Telefon',
  firma_adi: 'Firma',
  firma_telefon: 'Firma telefonu',
  firma_eposta: 'Firma e-postası',
  baslama_tarihi: 'Başlama',
  bitis_tarihi: 'Bitiş',
  cumartesi: 'Cumartesi',
  ucret: 'Ücret',
  gun_sayisi: 'Gün sayısı',
  yetkili_ad_soyad: 'Yetkili',
  yetkili_unvan: 'Unvan',
  yetkili_eposta: 'Yetkili e-postası',
  yetkili_telefon: 'Yetkili telefonu',
  onay_tarihi: 'Onay tarihi',
};

const findingLabel = (f: Finding) => (f.group === 'denetim' && f.no !== undefined ? `Madde ${f.no}` : f.itemId);

function FindingList({ items }: { items: Finding[] }) {
  return (
    <ul className="findings">
      {items.map((f) => (
        <li key={f.itemId} className={`finding f-${f.status} sev-${f.severity}`}>
          <span className="fid" title={f.itemId}>{findingLabel(f)}</span>
          <div>
            <strong>{f.title}</strong>
            <span className="ftag">
              {STATUS_TEXT[f.status]}
              {f.status === 'hata' && f.severity === 'uyari' && ' (uyarı)'}
            </span>
            {f.method && <span className="fmethod">{METHOD_TEXT[f.method] ?? f.method}</span>}
            {f.message && <p>{f.message}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CheckResult({ report, owner }: { report: CheckReport; owner: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const problems = report.findings.filter((f) => f.status === 'hata');
  const unchecked = report.findings.filter((f) => f.status === 'kontrol_edilemedi');
  const list = showAll ? report.findings : problems;
  const denetim = list.filter((f) => f.group !== 'ek');
  const ek = list.filter((f) => f.group === 'ek');
  const ex = report.extracted ?? {};
  const fields = Object.keys(FIELD_TEXT).filter((k) => k in ex).map((k) => [k, ex[k]] as const);
  return (
    <div className={`card ${report.verdict === 'gecti' ? 'ok-card' : 'bad-card'}`}>
      <h2>Ön kontrol sonucu</h2>
      <p>
        {report.verdict === 'gecti'
          ? owner
            ? 'Engelleyici bir sorun bulunmadı; başvurunuz komisyon onayına iletildi.'
            : 'Ön kontrol engelleyici bir sorun bulmadı.'
          : owner
            ? 'Başvurunuz aşağıdaki nedenlerle geri çevrildi. Düzeltip yeniden gönderin ya da gerekçenizi yazın.'
            : 'Ön kontrol başvuruyu aşağıdaki bulgularla geri çevirdi. Bulgular karar değildir; son karar komisyonundur.'}
        <small className="muted block">
          {new Date(report.createdAt).toLocaleString('tr-TR')} · {problems.length} hata, {unchecked.length} kontrol edilemeyen madde
          {report.checklistVersion && ` · kontrol listesi v${report.checklistVersion}`}
        </small>
      </p>
      {denetim.length > 0 && (
        <>
          <h3 className="fgroup">EK-1 denetim kuralları</h3>
          <FindingList items={denetim} />
        </>
      )}
      {ek.length > 0 && (
        <>
          <h3 className="fgroup">Bölüm ek kontrolleri</h3>
          <FindingList items={ek} />
        </>
      )}
      {!showAll && unchecked.length > 0 && (
        <p className="muted">
          {unchecked.length} madde otomatik kontrol edilemedi ({unchecked.map(findingLabel).join(', ')}); bunları komisyon elle inceler.
        </p>
      )}
      <button className="link" onClick={() => setShowAll(!showAll)}>
        {showAll ? 'Yalnızca sorunları göster' : `Tüm ${report.findings.length} maddeyi göster`}
      </button>
      {fields.length > 0 && (
        <details className="extracted">
          <summary>AI'nin EK-1'den okuduğu alanlar</summary>
          <dl>
            {fields.map(([k, v]) => (
              <div key={k}>
                <dt>{FIELD_TEXT[k]}</dt>
                <dd>{v === '' || v == null ? <span className="muted">boş</span> : String(v)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}
