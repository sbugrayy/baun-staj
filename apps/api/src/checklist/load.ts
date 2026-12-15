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
    kural: z.string(),
    yontem: z.array(z.string()).default([]),
    nasil: z.string().optional(),
    hata_mesaji: z.string().optional(),
    onem: z.enum(['engelleyici', 'uyari']),
  })
  .passthrough();

const fileSchema = z.object({ meta: z.object({ surum: z.string() }).passthrough(), maddeler: z.array(itemSchema) }).passthrough();

export type ChecklistItem = z.infer<typeof itemSchema>;
export interface Checklist {
  version: string;
  items: ChecklistItem[];
}

const defaultPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../config/kontrol-listesi.yaml');

/** Kontrol listesi YAML'ını okur ve doğrular. Liste koddan ayrıdır; madde eklemek kod değişikliği gerektirmez. */
export function loadChecklist(file = process.env.CHECKLIST_PATH ?? defaultPath): Checklist {
  const data = fileSchema.parse(parse(readFileSync(file, 'utf8')));
  return { version: data.meta.surum, items: data.maddeler };
}
