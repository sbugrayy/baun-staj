import type { CheckReport, DocumentKind, Finding, FindingStatus } from '@baun-staj/shared';
import { loadImages, readXlsx } from '../lib/documents.js';
import type { LlmProvider } from '../llm/types.js';
import type { Checklist, ChecklistItem } from './load.js';
import { type CheckContext, RULES } from './rules.js';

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

export interface RunCheckOptions {
  checklist: Checklist;
  provider: LlmProvider;
  ctx: CheckContext;
  log?: (msg: string, err?: unknown) => void;
}

/**
 * Başvuru ön kontrolü. 1) Kural motoru kesin maddeleri değerlendirir.
 * 2) Kalan, belge içeriğine dayalı maddeler her belge için LLM'e tek istekte gider.
 * Engelleyici bir hata varsa sonuç 'geri_cevrildi' olur. Sistem hiçbir zaman
 * başvuruyu kabul etmez; 'gecti' yalnızca komisyona iletilebilir demektir.
 */
export async function runCheck({ checklist, provider, ctx, log }: RunCheckOptions): Promise<CheckReport> {
  const byId = new Map<string, Finding>();

  const ruleItems = checklist.items.filter((i) => RULES[i.id]);
  for (const item of ruleItems) {
    const out = await RULES[item.id]!(ctx);
    byId.set(item.id, {
      itemId: item.id,
      title: item.baslik,
      severity: out.severity ?? item.onem,
      status: out.status,
      message: out.message,
      source: 'kural',
    });
  }

  const llmItems = checklist.items.filter((i) => !RULES[i.id]);
  for (const doc of ctx.documents) {
    const items = llmItems.filter((i) => documentKindsForItem(i).includes(doc.kind));
    if (items.length === 0) continue;
    let findings: Finding[];
    try {
      const images = await loadImages(doc.path, doc.mimeType);
      const text =
        doc.kind === 'ek3' ? (await readXlsx(doc.path)).rows.map((r) => r.join(' | ')).join('\n') : undefined;
      const res = await provider.reviewDocument({ kind: doc.kind, images, text, items, formContext: ctx.form });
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

  // Belgesi yüklenmemiş belge maddeleri: G01 eksik evrakı zaten raporlar.
  for (const item of llmItems) {
    if (!byId.has(item.id))
      byId.set(item.id, { itemId: item.id, title: item.baslik, severity: item.onem, status: 'uygulanmaz', source: 'llm' });
  }

  const order = new Map(checklist.items.map((i, idx) => [i.id, idx]));
  const findings = [...byId.values()].sort((a, b) => order.get(a.itemId)! - order.get(b.itemId)!);
  const blocked = findings.some((f) => f.status === 'hata' && f.severity === 'engelleyici');
  return {
    verdict: blocked ? 'geri_cevrildi' : 'gecti',
    findings,
    model: provider.visionModel,
    createdAt: new Date().toISOString(),
  };
}
