import { useEffect, useState } from 'react';
import { api, errorText } from '../api';

interface SheetExport {
  id: string;
  mode: 'google' | 'dosya';
  status: 'tamam' | 'hata';
  rowCount: number;
  target: string | null;
  error: string | null;
  createdAt: string;
  createdByName: string;
}

interface SheetsStatus {
  mode: 'google' | 'dosya';
  tab: string;
  history: SheetExport[];
}

const when = (iso: string) => new Date(iso).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

/** Başvuru listesini indirme (xlsx/CSV) ve komisyon için Google Sheets'e aktarma. */
export function ExportBar({ status, canPush }: { status: string; canPush: boolean }) {
  const [info, setInfo] = useState<SheetsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; url?: string | null } | null>(null);
  const qs = status ? `?status=${status}` : '';

  const load = () => {
    if (canPush) api.get<SheetsStatus>('/api/exports/sheets').then(setInfo).catch(() => {});
  };
  useEffect(load, [canPush]);

  async function push() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ mode: 'google' | 'dosya'; rowCount: number; url: string | null }>('/api/exports/sheets', {});
      setMsg({
        ok: true,
        url: r.url,
        text:
          r.mode === 'google'
            ? `${r.rowCount} başvuru Google Sheets'e aktarıldı.`
            : `${r.rowCount} başvuru hazırlandı. Google hesabı bağlı olmadığı için tabloya yazılmadı (deneme modu); listeyi xlsx olarak indirebilirsiniz.`,
      });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
      load();
    }
  }

  const last = info?.history.find((h) => h.status === 'tamam' && h.mode === 'google');

  return (
    <div className="card export-bar">
      <div className="export-actions">
        <strong>Listeyi dışa aktar</strong>
        <a className="btn" href={`/api/exports/applications.xlsx${qs}`}>
          Excel (xlsx)
        </a>
        <a className="btn" href={`/api/exports/applications.csv${qs}`}>
          CSV
        </a>
        {canPush && (
          <button className="btn primary" onClick={push} disabled={busy}>
            {busy ? 'Aktarılıyor…' : "Google Sheets'e aktar"}
          </button>
        )}
      </div>
      <p className="muted small-print">
        Excel ve CSV {status ? 'yalnız seçili durumdaki' : 'taslak dışındaki tüm'} başvuruları içerir. T.C. kimlik no, doğum tarihi ve
        telefon listeye konmaz.
        {canPush && info && (
          <>
            {' '}
            Google Sheets aktarımı süzgeçten bağımsızdır: taslak dışındaki tüm başvurularla “{info.tab}” sekmesini baştan yazar.
            {info.mode === 'dosya' && ' Sunucuda Google servis hesabı tanımlı değil; aktarım deneme modunda çalışır.'}
            {last && (
              <>
                {' '}
                Son aktarım: {when(last.createdAt)}, {last.createdByName}
                {last.target && (
                  <>
                    {' · '}
                    <a href={last.target} target="_blank" rel="noreferrer">
                      Tabloyu aç
                    </a>
                  </>
                )}
                .
              </>
            )}
          </>
        )}
      </p>
      {msg && (
        <p className={msg.ok ? 'ok-text' : 'error'}>
          {msg.text}
          {msg.url && (
            <>
              {' '}
              <a href={msg.url} target="_blank" rel="noreferrer">
                Tabloyu aç
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
