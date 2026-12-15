import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { type AkademikTakvim, isValidIso, validateTakvim } from '@baun-staj/shared';
import { z } from 'zod';
import { extractJson } from '../llm/prompts.js';
import type { LlmProvider } from '../llm/types.js';

const run = promisify(execFile);

/** PDF metnini sayfa düzenini koruyarak çıkarır (poppler-utils / pdftotext). */
export async function pdfToText(pdf: Buffer): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'takvim-'));
  try {
    const file = path.join(dir, 'takvim.pdf');
    await writeFile(file, pdf);
    const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { maxBuffer: 20 * 1024 * 1024, timeout: 60_000 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const iso = z.string().refine(isValidIso, 'YYYY-MM-DD olmalı');
const range = z.object({ start: iso, end: iso });

export const takvimSchema: z.ZodType<AkademikTakvim> = z.object({
  academicYear: z.string().regex(/^\d{4}-\d{4}$/),
  guz: range,
  guzAraSinav: range,
  guzFinal: range,
  guzButunleme: range,
  bahar: range,
  baharAraSinav: range,
  baharFinal: range,
  baharButunleme: range,
  yazOkulu: range.nullable(),
  yazOkuluSinav: range.nullable(),
  tekDers: z.array(iso),
});

export function takvimSystemPrompt(): string {
  return [
    'Balıkesir Üniversitesi akademik takvim PDF metninden tarih çıkaran bir asistansın.',
    'Yalnızca istenen JSON nesnesini döndür; açıklama yazma. Tarihler YYYY-MM-DD biçiminde olmalı.',
    'PDF birden çok tablo içerebilir (ör. EK-1, EK-2 ya da birim grupları). "Mühendislik Fakültesi" adının geçtiği tabloyu kullan.',
    'Böyle bir tablo yoksa "Tüm Akademik Birimler" tablosunu kullan. Tıp Fakültesi, hazırlık sınıfı ve meslek yüksekokulu tablolarını kullanma.',
    'Bir tarih metinde yoksa uydurma; yaz öğretimi yoksa null yaz.',
  ].join('\n');
}

export function takvimUserPrompt(text: string, academicYear?: string): string {
  return `${academicYear ? `Beklenen eğitim-öğretim yılı: ${academicYear}\n` : ''}Şu alanları doldur:
{
  "academicYear": "YYYY-YYYY",
  "guz": {"start": "güz yarıyılı ilk ders günü", "end": "güz yarıyılı son ders günü"},
  "guzAraSinav": {"start": "", "end": ""},
  "guzFinal": {"start": "güz yarıyıl sonu sınavları başlangıcı", "end": ""},
  "guzButunleme": {"start": "", "end": ""},
  "bahar": {"start": "", "end": ""},
  "baharAraSinav": {"start": "", "end": ""},
  "baharFinal": {"start": "", "end": ""},
  "baharButunleme": {"start": "", "end": ""},
  "yazOkulu": {"start": "", "end": ""} veya null,
  "yazOkuluSinav": {"start": "", "end": ""} veya null,
  "tekDers": ["tek ders sınavı günleri"]
}

PDF METNİ:
${text.slice(0, 60_000)}`;
}

export class ExtractionError extends Error {}

/** PDF metninden takvimi LLM ile çıkarır; şema ve tutarlılık kontrolünden geçmeyeni reddeder. */
export async function extractTakvim(text: string, llm: LlmProvider, academicYear?: string): Promise<AkademikTakvim> {
  if (text.trim().length < 50) throw new ExtractionError('PDF metni okunamadı (taranmış görüntü olabilir)');
  let raw: unknown;
  try {
    const answer = await llm.chat([
      { role: 'system', content: takvimSystemPrompt() },
      { role: 'user', content: takvimUserPrompt(text, academicYear) },
    ]);
    raw = extractJson(answer);
  } catch (err) {
    throw new ExtractionError(`Takvim AI ile çıkarılamadı: ${(err as Error).message}`);
  }
  const parsed = takvimSchema.safeParse(raw);
  if (!parsed.success)
    throw new ExtractionError(`AI yanıtı beklenen biçimde değil: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`);
  if (academicYear && parsed.data.academicYear !== academicYear)
    throw new ExtractionError(`PDF ${parsed.data.academicYear} yılına ait görünüyor, ${academicYear} bekleniyordu`);
  const errors = validateTakvim(parsed.data);
  if (errors.length) throw new ExtractionError(`Çıkarılan tarihler tutarsız: ${errors.join('; ')}`);
  return parsed.data;
}
