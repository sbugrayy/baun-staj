import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldTr } from '@baun-staj/shared';
import type { Checklist } from '../checklist/load.js';

export type SourceKind = 'dosya' | 'kontrol' | 'sss';

export interface KbChunk {
  key: string;
  sourceKind: SourceKind;
  sourceId: string;
  sourceTitle: string;
  sourceUrl: string | null;
  heading: string;
  content: string;
  contentHash: string;
  searchText: string;
}

export interface FaqRow {
  id: string;
  question: string;
  answer: string;
}

const defaultDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../config/bilgi-tabani');

export function knowledgeDir(dir?: string): string {
  return dir ?? process.env.KNOWLEDGE_DIR ?? defaultDir;
}

const MAX_CHUNK = 1400;

function hash(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}

function frontMatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const kv = /^(\w+):\s*(.*?)\s*(#.*)?$/.exec(line);
    if (kv) meta[kv[1]!] = kv[2]!;
  }
  return { meta, body: text.slice(m[0].length) };
}

/** Uzun bölümü paragraf sınırlarından MAX_CHUNK'ı geçmeyecek parçalara böler. */
function splitLong(text: string): string[] {
  if (text.length <= MAX_CHUNK) return [text];
  const parts: string[] = [];
  let cur = '';
  for (const p of text.split(/\n\s*\n/)) {
    if (cur && cur.length + p.length + 2 > MAX_CHUNK) {
      parts.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) parts.push(cur);
  return parts;
}

function make(
  sourceKind: SourceKind,
  sourceId: string,
  n: number,
  sourceTitle: string,
  sourceUrl: string | null,
  heading: string,
  content: string,
): KbChunk {
  const c = content.trim();
  return {
    key: `${sourceKind}:${sourceId}#${n}`,
    sourceKind,
    sourceId,
    sourceTitle,
    sourceUrl,
    heading,
    content: c,
    contentHash: hash(`${sourceTitle}\n${heading}\n${c}`),
    searchText: foldTr(`${heading}\n${c}`),
  };
}

/** Markdown dosyasını "## " başlıklarına göre parçalar. Başlıksız giriş metni ayrı parça olur. */
export function chunkMarkdown(fileName: string, text: string): KbChunk[] {
  const { meta, body } = frontMatter(text.replace(/\r/g, ''));
  const id = fileName.replace(/\.md$/, '');
  const title = meta.baslik ?? /^#\s+(.+)$/m.exec(body)?.[1] ?? id;
  const url = meta.kaynak || null;
  const chunks: KbChunk[] = [];
  let n = 0;
  const sections = body.split(/^## /m);
  const intro = sections.shift()!.replace(/^#\s+.+$/m, '').trim();
  if (intro.length > 40) for (const p of splitLong(intro)) chunks.push(make('dosya', id, n++, title, url, title, p));
  for (const s of sections) {
    const nl = s.indexOf('\n');
    const heading = (nl < 0 ? s : s.slice(0, nl)).trim();
    const content = nl < 0 ? '' : s.slice(nl + 1).trim();
    if (!content) continue;
    for (const p of splitLong(content)) chunks.push(make('dosya', id, n++, title, url, heading, p));
  }
  return chunks;
}

export interface KnowledgeFile {
  name: string;
  title: string;
  priority: number;
}

export function loadKnowledgeFiles(dir = knowledgeDir()): { files: KnowledgeFile[]; chunks: KbChunk[] } {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort();
  } catch {
    return { files: [], chunks: [] };
  }
  const files: KnowledgeFile[] = [];
  const chunks: KbChunk[] = [];
  for (const name of names) {
    const text = readFileSync(path.join(dir, name), 'utf8');
    const { meta } = frontMatter(text.replace(/\r/g, ''));
    const c = chunkMarkdown(name, text);
    files.push({ name, title: c[0]?.sourceTitle ?? name, priority: Number(meta.oncelik ?? 5) || 5 });
    chunks.push(...c);
  }
  return { files, chunks };
}

/** Ön kontrol listesinin her maddesi ayrı bir parça: "neden geri çevrildim" sorularına cevap olur. */
export function checklistChunks(checklist: Checklist): KbChunk[] {
  const title = `Ön kontrol listesi (sürüm ${checklist.version})`;
  return checklist.items.map((i, n) => {
    const evrak = i.evrak.length ? `Evrak: ${i.evrak.join(', ')}.\n` : '';
    const onem = i.onem === 'engelleyici' ? 'Engelleyici: bu madde sağlanmazsa ön kontrol başvuruyu gerekçesiyle geri çevirir.' : 'Uyarı: başvuruyu durdurmaz, komisyona not olarak gider.';
    return make('kontrol', i.id, n, title, null, `${i.id} ${i.baslik}`, `${evrak}Kural: ${i.kural}\n${onem}`);
  });
}

export function faqChunks(rows: FaqRow[]): KbChunk[] {
  return rows.map((r) => make('sss', r.id, 0, 'Komisyonun eklediği SSS', null, r.question, r.answer));
}
