import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';

const itemSchema = z
  .object({
    id: z.string(),
    baslik: z.string(),
    evrak: z.array(z.string()).default([]),
    no: z.number().int().optional(),
    /** 'denetim': hocanın EK-1 denetim kuralları; 'ek': bölüm ek kontrolleri. */
    grup: z.enum(['denetim', 'ek']).default('ek'),
    bolum: z.string().optional(),
    kural: z.string(),
    kosullar: z.array(z.string()).default([]),
    /** kural: kodla karar; model: modelle karar; model_pdf: model + PDF iç yapısı; kural_model: ikisi birden. */
    yontem: z.enum(['kural', 'model', 'model_pdf', 'kural_model']),
    nasil: z.string().optional(),
    hata_mesaji: z.string().optional(),
    onem: z.enum(['engelleyici', 'uyari']),
  })
  .passthrough();

const fileSchema = z
  .object({
    meta: z.object({ surum: z.string(), ortak_tanimlar: z.record(z.string()).default({}) }).passthrough(),
    maddeler: z.array(itemSchema),
  })
  .passthrough();

export type ChecklistItem = z.infer<typeof itemSchema>;
export interface Checklist {
  version: string;
  items: ChecklistItem[];
  /** Denetim kurallarının "Ortak tanımlar" bölümü; model istemine eklenir. */
  definitions: Record<string, string>;
}

/** Madde modelle (görsel dil modeli) değerlendiriliyor mu? */
export const usesModel = (i: ChecklistItem) => i.yontem !== 'kural';

const defaultPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../config/kontrol-listesi.yaml');

/** Kontrol listesi YAML'ını okur ve doğrular. Liste koddan ayrıdır; madde eklemek kod değişikliği gerektirmez. */
export function loadChecklist(file = process.env.CHECKLIST_PATH ?? defaultPath): Checklist {
  const data = fileSchema.parse(parse(readFileSync(file, 'utf8')));
  return { version: data.meta.surum, items: data.maddeler, definitions: data.meta.ortak_tanimlar };
}
