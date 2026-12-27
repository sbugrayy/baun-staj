import { type CheckReport, type DocumentKind, EK1_FIELDS, type Ek1Fields, type Finding, type FindingStatus } from '@baun-staj/shared';
import { loadImages, readXlsx } from '../lib/documents.js';
import { describeInspection, type PdfInspection } from '../lib/pdf-inspect.js';
import type { LlmProvider } from '../llm/types.js';
import { type Checklist, type ChecklistItem, usesModel } from './load.js';
import { type CheckContext, type CheckDocument, RULES } from './rules.js';

/** Modele gönderilen EK-3 metninin üst sınırı; doldurulmuş şablon bunun çok altındadır. */
const EK3_TEXT_CHARS = 20_000;

/** Maddedeki 'evrak' metinlerinden ilgili belge türlerini çıkarır. */
export function documentKindsForItem(item: ChecklistItem): DocumentKind[] {
  const kinds = new Set<DocumentKind>();
  for (const e of item.evrak) {
    const t = e.toUpperCase();
    if (/EK-1A/.test(t)) kinds.add('ek1a');
    if (/EK-1(?!A)/.test(t)) kinds.add('ek1');
    if (/EK-2/.test(t)) kinds.add('ek2');
    if (/EK-3/.test(t)) kinds.add('ek3');
    if (/TRANSKRİPT|TRANSKRIPT/.test(t)) kinds.add('transkript');
  }
  return [...kinds];
}

const RANK: Record<FindingStatus, number> = { uygulanmaz: 0, gecti: 1, kontrol_edilemedi: 2, hata: 3 };

function worse(a: Finding | undefined, b: Finding): Finding {
  if (!a) return b;
  return RANK[b.status] > RANK[a.status] ? b : a;
}

const isFormKind = (k: DocumentKind) => k === 'ek1' || k === 'ek1a';

/** Modelin döndürdüğü alanları bilinen anahtarlarla sınırlar. */
function toEk1Fields(raw: Record<string, unknown> | undefined): Ek1Fields | null {
  if (!raw) return null;
  const out: Ek1Fields = {};
  let n = 0;
  for (const key of Object.keys(EK1_FIELDS) as (keyof typeof EK1_FIELDS)[]) {
    const v = raw[key];
    if (v === undefined) continue;
    n++;
    out[key] = v === null || typeof v === 'boolean' ? v : String(v);
  }
  return n > 0 ? out : null;
}

export interface RunCheckOptions {
  checklist: Checklist;
  provider: LlmProvider;
  ctx: CheckContext;
  /** PDF iç yapısını inceler (madde 19, 20, 22); verilmezse PDF incelemesi yapılmaz. */
  inspect?: (doc: CheckDocument) => Promise<PdfInspection | null>;
  log?: (msg: string, err?: unknown) => void;
}

/**
 * Başvuru ön kontrolü (hocanın EK-1 denetim kuralları + bölüm ek kontrolleri).
 *
 * 1) PDF belgelerin iç yapısı incelenir (taranmış mı, ayrı eklenmiş resim var mı).
 * 2) Her belge görsel dil modeline tek istekte gider: model EK-1 alanlarını okur ve
 *    "modelle karar" maddelerine karar verir. PDF bulguları isteme kanıt olarak eklenir.
 * 3) "Kuralla karar" maddeleri modelin okuduğu değerlerle kodla değerlendirilir.
 * 4) Hem kural hem model kısmı olan maddelerde kötü olan sonuç alınır.
 *
 * Engelleyici bir hata varsa sonuç 'geri_cevrildi' olur. Sistem hiçbir zaman başvuruyu
 * kabul etmez; 'gecti' yalnızca komisyona iletilebilir demektir.
 */
export async function runCheck({ checklist, provider, ctx, inspect, log }: RunCheckOptions): Promise<CheckReport> {
  const byId = new Map<string, Finding>();
  const itemById = new Map(checklist.items.map((i) => [i.id, i]));
  const pdf: Partial<Record<DocumentKind, PdfInspection | null>> = {};
  let ek1Fields: Ek1Fields | null = null;

  if (inspect) {
    for (const doc of ctx.documents) {
      if (doc.mimeType !== 'application/pdf' || !isFormKind(doc.kind)) continue;
      try {
        pdf[doc.kind] = await inspect(doc);
      } catch (err) {
        log?.(`PDF incelemesi başarısız (${doc.kind})`, err);
        pdf[doc.kind] = null;
      }
    }
  }

  const modelItems = checklist.items.filter(usesModel);
  for (const doc of ctx.documents) {
    const items = modelItems.filter((i) => documentKindsForItem(i).includes(doc.kind));
    const wantFields = isFormKind(doc.kind);
    if (items.length === 0 && !wantFields) continue;
    let findings: Finding[];
    try {
      const images = await loadImages(doc.path, doc.mimeType);
      const text = doc.kind === 'ek3' ? (await readXlsx(doc.path)).rows.map((r) => r.join(' | ')).join('\n').slice(0, EK3_TEXT_CHARS) : undefined;
      const p = pdf[doc.kind];
      const res = await provider.reviewDocument({
        kind: doc.kind,
        images,
        text,
        items,
        formContext: ctx.form,
        fields: wantFields ? { ...EK1_FIELDS } : undefined,
        definitions: checklist.definitions,
        evidence: p ? describeInspection(p) : undefined,
      });
      if (wantFields) ek1Fields = toEk1Fields(res.extracted);
      const known = new Map(items.map((i) => [i.id, i]));
      findings = res.findings
        .filter((f) => known.has(f.itemId))
        .map((f) => ({
          itemId: f.itemId,
          title: known.get(f.itemId)!.baslik,
          severity: known.get(f.itemId)!.onem,
          status: f.status,
          message: f.message,
          source: 'llm' as const,
        }));
    } catch (err) {
      log?.(`LLM belge kontrolü başarısız (${doc.kind})`, err);
      findings = items.map((i) => ({
        itemId: i.id,
        title: i.baslik,
        severity: i.onem,
        status: 'kontrol_edilemedi' as const,
        message: 'Belge AI ile incelenemedi (hizmet hatası). Komisyon elle kontrol etmeli.',
        source: 'llm' as const,
      }));
    }
    for (const f of findings) byId.set(f.itemId, worse(byId.get(f.itemId), f));
  }

  const ruleCtx: CheckContext = { ...ctx, ek1Fields, pdf };
  for (const item of checklist.items) {
    const rule = RULES[item.id];
    if (!rule) continue;
    const out = await rule(ruleCtx);
    const f: Finding = {
      itemId: item.id,
      title: item.baslik,
      severity: out.severity ?? item.onem,
      status: out.status,
      message: out.message,
      source: 'kural',
    };
    const prev = byId.get(item.id);
    // Model "geçti" dediyse ama kural "uygulanmaz" diyorsa modelin kararı kalır (worse bunu sağlar).
    byId.set(item.id, worse(prev, f));
  }

  // Değerlendirilemeyen model maddeleri (ilgili belge yüklenmemiş): E01 eksik evrakı raporlar.
  for (const item of checklist.items) {
    if (!byId.has(item.id))
      byId.set(item.id, { itemId: item.id, title: item.baslik, severity: item.onem, status: 'uygulanmaz', source: usesModel(item) ? 'llm' : 'kural' });
  }

  const order = new Map(checklist.items.map((i, idx) => [i.id, idx]));
  const findings = [...byId.values()]
    .filter((f) => itemById.has(f.itemId))
    .sort((a, b) => order.get(a.itemId)! - order.get(b.itemId)!)
    .map((f) => {
      const item = itemById.get(f.itemId)!;
      return { ...f, no: item.no, group: item.grup, method: item.yontem };
    });
  const blocked = findings.some((f) => f.status === 'hata' && f.severity === 'engelleyici');
  return {
    verdict: blocked ? 'geri_cevrildi' : 'gecti',
    findings,
    model: provider.visionModel,
    checklistVersion: checklist.version,
    extracted: ek1Fields ?? undefined,
    pdf: Object.keys(pdf).length ? (pdf as Record<string, unknown>) : undefined,
    createdAt: new Date().toISOString(),
  };
}
