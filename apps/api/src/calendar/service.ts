import { createHash } from 'node:crypto';
import {
  type AkademikTakvim,
  egitimYili,
  type Gozlem,
  type Holiday,
  kuralOgren,
  kuraliAcikla,
  pencereleriTuret,
  takvimOlaylari,
  turetilmisOlaylar,
  toIso,
  type TuretilmisPencereler,
} from '@baun-staj/shared';
import type { Sql } from '../db.js';
import { notifyRole } from '../lib/notify.js';
import type { LlmProvider } from '../llm/types.js';
import { ExtractionError, extractTakvim, pdfToText } from './extract.js';
import { takvimBaglantilariniBul } from './links.js';

export const DEFAULT_CALENDAR_PAGE = 'https://oidb.balikesir.edu.tr/akademik-takvim';

export interface CalendarRow {
  academicYear: string;
  sourceUrl: string | null;
  pdfSha256: string | null;
  data: AkademikTakvim;
  extraction: 'ai' | 'elle' | 'seed';
  derived: DerivedInfo | null;
  status: 'taslak' | 'onaylandi';
  fetchedAt: string;
  updatedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
}

/** academic_calendars.derived içeriği: pencereler + kuralın nasıl öğrenildiği. */
export interface DerivedInfo extends TuretilmisPencereler {
  ogrenme: {
    gozlemler: { academicYear: string; acilis: string; kapanis: string; kaynak: string }[];
    acilisAdaylari: string[];
    kapanisAdaylari: string[];
  };
}

/** jsonb anahtar sırasını değiştirdiği için anahtarları sıralayarak karşılaştır. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x,
  );
}

function nextYear(y: string): string {
  const a = Number(y.slice(0, 4)) + 1;
  return `${a}-${a + 1}`;
}

export async function loadCalendars(sql: Sql): Promise<CalendarRow[]> {
  return sql<CalendarRow[]>`
    SELECT academic_year AS "academicYear", source_url AS "sourceUrl", pdf_sha256 AS "pdfSha256", data, extraction,
           derived, status, fetched_at AS "fetchedAt", updated_at AS "updatedAt",
           approved_by AS "approvedBy", approved_at AS "approvedAt"
    FROM academic_calendars ORDER BY academic_year`;
}

/**
 * Geçmiş eğitim-öğretim yıllarının takvimi komisyon onayı beklemez; yalnız
 * içinde bulunulan ve sonraki yıllar onaylanır.
 */
export function isApproved(cal: Pick<CalendarRow, 'academicYear' | 'status'>, today: string): boolean {
  return cal.status === 'onaylandi' || cal.academicYear < egitimYili(today);
}

/**
 * Tüm yıllar için takvim olaylarını ve türetilmiş başvuru pencerelerini yeniden
 * hesaplar. Bir yılın kuralı, o yıl ve önceki yıllardaki bölüm uygulamaları
 * (gözlemler) ile o yılların takvimleri eşleştirilerek öğrenilir.
 */
export async function recompute(sql: Sql, today: string = toIso(new Date())): Promise<void> {
  const calendars = await loadCalendars(sql);
  const byYear = new Map(calendars.map((c) => [c.academicYear, c]));
  const holidays = await sql<Holiday[]>`SELECT date, name FROM holidays ORDER BY date`;
  const obs = await sql<{ academicYear: string; start: string; end: string; source: string }[]>`
    SELECT academic_year AS "academicYear", start_date AS start, end_date AS "end", source
    FROM calendar_observations WHERE kind = 'yaz_basvuru' ORDER BY academic_year`;

  await sql.begin(async (tx) => {
    for (const cal of calendars) {
      const year = cal.academicYear;
      const approved = isApproved(cal, today);
      const gozlemler: (Gozlem & { academicYear: string })[] = obs
        .filter((o) => o.academicYear <= year && byYear.has(o.academicYear))
        .map((o) => ({ academicYear: o.academicYear, takvim: byYear.get(o.academicYear)!.data, acilis: o.start, kapanis: o.end, kaynak: o.source }));
      const ogrenilen = kuralOgren(gozlemler);
      const pencereler = pencereleriTuret(cal.data, {
        holidays: [...holidays],
        ogrenilen,
        sonrakiGuzBaslangici: byYear.get(nextYear(year))?.data.guz.start ?? null,
      });
      const derived: DerivedInfo = {
        ...pencereler,
        ogrenme: {
          gozlemler: gozlemler.map((g) => ({ academicYear: g.academicYear, acilis: g.acilis, kapanis: g.kapanis, kaynak: g.kaynak ?? '' })),
          acilisAdaylari: ogrenilen.acilis.eslesenler.map(kuraliAcikla),
          kapanisAdaylari: ogrenilen.kapanis.eslesenler.map(kuraliAcikla),
        },
      };
      await tx`UPDATE academic_calendars SET derived = ${tx.json(derived as never)} WHERE academic_year = ${year}`;

      // Takvimden gelen olaylar: eski örnek (seed) ve önceki çekim kayıtları yenisiyle değişir.
      await tx`DELETE FROM academic_calendar_events WHERE academic_year = ${year} AND source IN ('seed', 'takvim')`;
      for (const e of takvimOlaylari(cal.data)) {
        await tx`
          INSERT INTO academic_calendar_events (academic_year, kind, title, start_date, end_date, source, approved)
          VALUES (${year}, ${e.kind}, ${e.title}, ${e.start}, ${e.end}, 'takvim', ${approved})`;
      }

      // Türetilen pencereler: komisyonun elle düzelttikleri korunur.
      await tx`DELETE FROM academic_calendar_events WHERE academic_year = ${year} AND source = 'turetilmis' AND NOT overridden`;
      const kept = await tx<{ kind: string; title: string }[]>`
        SELECT kind, title FROM academic_calendar_events WHERE academic_year = ${year} AND source = 'turetilmis'`;
      for (const e of turetilmisOlaylar(pencereler)) {
        if (kept.some((k) => k.kind === e.kind && k.title === e.title)) continue;
        await tx`
          INSERT INTO academic_calendar_events (academic_year, kind, title, start_date, end_date, source, approved)
          VALUES (${year}, ${e.kind}, ${e.title}, ${e.start}, ${e.end}, 'turetilmis', ${approved})`;
      }
      await tx`UPDATE academic_calendar_events SET approved = ${approved} WHERE academic_year = ${year} AND source IN ('takvim', 'turetilmis')`;
    }
  });
}

export interface SaveCalendarInput {
  data: AkademikTakvim;
  extraction: CalendarRow['extraction'];
  sourceUrl?: string | null;
  pdfSha256?: string | null;
  status?: CalendarRow['status'];
}

/** Takvimi kaydeder. Tarihler değiştiyse onay düşer ve komisyon yeniden onaylamalıdır. Değişti mi döner. */
export async function saveCalendar(sql: Sql, input: SaveCalendarInput): Promise<boolean> {
  const year = input.data.academicYear;
  const [old] = await sql<{ data: AkademikTakvim; status: string }[]>`
    SELECT data, status FROM academic_calendars WHERE academic_year = ${year}`;
  const changed = !old || stable(old.data) !== stable(input.data);
  const status = input.status ?? (changed ? 'taslak' : (old!.status as CalendarRow['status']));
  await sql`
    INSERT INTO academic_calendars (academic_year, source_url, pdf_sha256, data, extraction, status)
    VALUES (${year}, ${input.sourceUrl ?? null}, ${input.pdfSha256 ?? null}, ${sql.json(input.data as never)}, ${input.extraction}, ${status})
    ON CONFLICT (academic_year) DO UPDATE SET
      source_url = COALESCE(EXCLUDED.source_url, academic_calendars.source_url),
      pdf_sha256 = COALESCE(EXCLUDED.pdf_sha256, academic_calendars.pdf_sha256),
      data = EXCLUDED.data,
      extraction = CASE WHEN ${changed} THEN EXCLUDED.extraction ELSE academic_calendars.extraction END,
      status = EXCLUDED.status,
      fetched_at = now(),
      updated_at = CASE WHEN ${changed} THEN now() ELSE academic_calendars.updated_at END,
      approved_by = CASE WHEN EXCLUDED.status = 'onaylandi' THEN academic_calendars.approved_by END,
      approved_at = CASE WHEN EXCLUDED.status = 'onaylandi' THEN academic_calendars.approved_at END`;
  return changed;
}

export interface ImportPdfResult {
  academicYear: string;
  changed: boolean;
  skipped?: boolean;
}

/** Bir PDF'i okur, takvimi AI ile çıkarır ve kaydeder. Aynı PDF daha önce işlendiyse atlar. */
export async function importPdf(
  sql: Sql,
  llm: LlmProvider,
  pdf: Buffer,
  opts: { sourceUrl?: string | null; academicYear?: string; force?: boolean; minYear?: string },
): Promise<ImportPdfResult> {
  const sha = createHash('sha256').update(pdf).digest('hex');
  if (!opts.force && opts.academicYear) {
    const [same] = await sql`SELECT 1 FROM academic_calendars WHERE academic_year = ${opts.academicYear} AND pdf_sha256 = ${sha}`;
    if (same) return { academicYear: opts.academicYear, changed: false, skipped: true };
  }
  const text = await pdfToText(pdf);
  const data = await extractTakvim(text, llm, opts.academicYear);
  if (opts.minYear && data.academicYear < opts.minYear)
    throw new ExtractionError(`PDF geçmiş bir yıla (${data.academicYear}) ait; geçmiş yılların takvimi AI ile güncellenmez`);
  const changed = await saveCalendar(sql, { data, extraction: 'ai', sourceUrl: opts.sourceUrl ?? null, pdfSha256: sha });
  return { academicYear: data.academicYear, changed };
}

export interface SyncDeps {
  sql: Sql;
  llm: LlmProvider;
  pageUrl?: string;
  fetchImpl?: typeof fetch;
  /** Bugünün tarihi (YYYY-MM-DD); takvimi çekilecek eğitim-öğretim yılını belirler. */
  today?: string;
}

export interface SyncResult {
  ok: boolean;
  message: string;
  imported: ImportPdfResult[];
}

/**
 * Komisyon "Takvimi şimdi çek" dediğinde çalışır. Akademik takvim sayfasından
 * yalnızca içinde bulunulan eğitim-öğretim yılının PDF'ini çeker ve AI ile
 * okur; geçmiş yılların takvimi (kuralın öğrenildiği veri) yeniden işlenmez.
 * Değişiklik varsa pencereler yeniden hesaplanır. Hata olursa son başarılı
 * sürüm kullanılmaya devam eder.
 */
export async function syncFromWeb(deps: SyncDeps): Promise<SyncResult> {
  const { sql, llm } = deps;
  const f = deps.fetchImpl ?? fetch;
  const pageUrl = deps.pageUrl ?? DEFAULT_CALENDAR_PAGE;
  const imported: ImportPdfResult[] = [];
  const errors: string[] = [];
  let result: SyncResult;
  try {
    const res = await f(pageUrl, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Takvim sayfası açılamadı: HTTP ${res.status}`);
    const today = deps.today ?? toIso(new Date());
    const year = egitimYili(today);
    const all = takvimBaglantilariniBul(await res.text(), pageUrl);
    if (all.length === 0) throw new Error('Takvim sayfasında PDF bağlantısı bulunamadı');
    const links = all.filter((l) => l.academicYear === year);
    if (links.length === 0) throw new Error(`Takvim sayfasında ${year} akademik takvimi henüz yok`);
    for (const link of links) {
      try {
        const pdfRes = await f(link.url, { signal: AbortSignal.timeout(60_000) });
        if (!pdfRes.ok) throw new Error(`HTTP ${pdfRes.status}`);
        const pdf = Buffer.from(await pdfRes.arrayBuffer());
        imported.push(await importPdf(sql, llm, pdf, { sourceUrl: link.url, academicYear: link.academicYear }));
      } catch (err) {
        errors.push(`${link.academicYear}: ${(err as Error).message}`);
      }
    }
    const changed = imported.filter((i) => i.changed);
    if (changed.length) {
      await recompute(sql, today);
      await notifyRole(
        sql,
        'komisyon',
        'Akademik takvim güncellendi',
        `${changed.map((c) => c.academicYear).join(', ')} akademik takvimi değişti. Staj başvuru pencereleri yeniden hesaplandı; onayınızı bekliyor.`,
        '/takvim',
      );
    }
    const ok = errors.length === 0;
    const parts = [
      changed.length ? `Güncellenen: ${changed.map((c) => c.academicYear).join(', ')}` : 'Değişiklik yok',
      ...errors.map((e) => `Hata: ${e}`),
    ];
    result = { ok, message: parts.join('. '), imported };
  } catch (err) {
    result = { ok: false, message: (err as Error).message, imported };
  }
  if (!result.ok) {
    const [last] = await sql<{ ok: boolean }[]>`SELECT ok FROM calendar_sync_runs ORDER BY started_at DESC LIMIT 1`;
    // Aynı hatayı her gün tekrar bildirme: yalnız başarılıdan hataya geçişte
    if (!last || last.ok)
      await notifyRole(sql, 'komisyon', 'Akademik takvim çekilemedi', `${result.message}. Son başarılı sürüm kullanılmaya devam ediyor; gerekirse takvim ekranından PDF yükleyin.`, '/takvim');
  }
  await sql`INSERT INTO calendar_sync_runs (ok, message) VALUES (${result.ok}, ${result.message})`;
  return result;
}
