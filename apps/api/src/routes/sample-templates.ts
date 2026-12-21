import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../app.js';
import { requireUser } from '../auth.js';
import { storedFileStream } from '../lib/files.js';
import { HttpError, notFound } from '../lib/http.js';
import { scanPdf } from '../lib/sample-docs.js';
import type { SampleKind, TemplateStructure } from '../llm/types.js';
import { processUpload, SAMPLE_KINDS } from '../sample-templates/extract.js';
import { renderTemplatePdf } from '../sample-templates/render.js';

const MAX_TEMPLATE_BYTES = 20 * 1024 * 1024;
const idParam = z.object({ id: z.string().uuid() });
const kindSchema = z.enum(SAMPLE_KINDS);
const variantQuery = z.object({ variant: z.enum(['dijital', 'taranmis']).default('dijital') });

interface ListRow {
  id: string;
  kind: SampleKind;
  title: string;
  fieldCount: number;
  piiRemoved: number;
  guardReplaced: number;
  hasScanned: boolean;
  createdAt: string;
  createdBy: string;
}

interface DetailRow extends ListRow {
  sourceMime: string;
  structure: TemplateStructure;
}

/** Staj Komisyonu'nun anonim örnek belge şablonlarını yönettiği uçlar. */
export async function sampleTemplateRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { sql, cfg } = deps;
  const komisyon = (req: Parameters<typeof requireUser>[0]) => requireUser(req, 'komisyon');

  app.get('/api/sample-templates', async (req) => {
    komisyon(req);
    return sql<ListRow[]>`
      SELECT t.id, t.kind, t.title,
             COALESCE(jsonb_array_length(t.structure->'fields'), 0)::int AS "fieldCount",
             t.pii_removed AS "piiRemoved",
             t.guard_replaced AS "guardReplaced",
             (t.scanned_path IS NOT NULL) AS "hasScanned",
             t.created_at AS "createdAt",
             u.full_name AS "createdBy"
      FROM sample_templates t
      JOIN users u ON u.id = t.created_by
      ORDER BY t.created_at DESC`;
  });

  app.get('/api/sample-templates/:id', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const [row] = await sql<DetailRow[]>`
      SELECT t.id, t.kind, t.title, t.source_mime AS "sourceMime", t.structure,
             COALESCE(jsonb_array_length(t.structure->'fields'), 0)::int AS "fieldCount",
             t.pii_removed AS "piiRemoved",
             t.guard_replaced AS "guardReplaced",
             (t.scanned_path IS NOT NULL) AS "hasScanned",
             t.created_at AS "createdAt",
             u.full_name AS "createdBy"
      FROM sample_templates t
      JOIN users u ON u.id = t.created_by
      WHERE t.id = ${id}`;
    if (!row) throw notFound('Örnek şablon');
    return row;
  });

  app.post('/api/sample-templates', async (req) => {
    const user = komisyon(req);
    if (!req.isMultipart()) throw new HttpError(400, 'Dosya yükleme isteği multipart biçiminde olmalı');

    let rawKind: string | undefined;
    let fileBuf: Buffer | null = null;

    // Ham dosya yalnız bellek tamponunda tutulur; özgün dosya adı alınmaz ve saklanmaz.
    const parts = req.parts({ limits: { fileSize: MAX_TEMPLATE_BYTES, files: 1 } });
    for await (const part of parts) {
      if (part.type === 'field') {
        if (part.fieldname === 'kind' && typeof part.value === 'string') {
          rawKind = part.value.trim();
        }
      } else {
        const buf = await part.toBuffer();
        if (part.file.truncated) throw new HttpError(413, 'Dosya boyutu en fazla 20 MB olabilir');
        fileBuf = buf;
      }
    }

    const parsedKind = kindSchema.safeParse(rawKind);
    if (!parsedKind.success) throw new HttpError(400, 'Geçerli bir belge türü seçin');
    if (!fileBuf || fileBuf.length === 0) throw new HttpError(400, 'Dosya gönderilmedi');
    if (fileBuf.length > MAX_TEMPLATE_BYTES) throw new HttpError(413, 'Dosya boyutu en fazla 20 MB olabilir');

    const kind = parsedKind.data;
    const { structure, piiRemoved, guardReplaced, sourceMime } = await processUpload({ buffer: fileBuf, kind }, deps.llm);

    const digitalPdf = await renderTemplatePdf(structure, kind);
    const scannedPdf = await scanPdf(digitalPdf);

    const id = randomUUID();
    const dir = path.resolve(cfg.STORAGE_DIR, 'sample-templates', id);
    await mkdir(dir, { recursive: true });

    const digitalPath = path.join(dir, 'ornek-dijital.pdf');
    const scannedPath = scannedPdf ? path.join(dir, 'ornek-taranmis.pdf') : null;

    try {
      await writeFile(digitalPath, digitalPdf);
      if (scannedPdf && scannedPath) await writeFile(scannedPath, scannedPdf);

      const [inserted] = await sql<{ createdAt: string }[]>`
        INSERT INTO sample_templates
          (id, kind, title, source_mime, structure, pii_removed, guard_replaced, digital_path, scanned_path, created_by)
        VALUES
          (${id}, ${kind}, ${structure.title}, ${sourceMime}, ${sql.json(structure as never)},
           ${piiRemoved}, ${guardReplaced}, ${digitalPath}, ${scannedPath}, ${user.id})
        RETURNING created_at AS "createdAt"`;

      return {
        id,
        kind,
        title: structure.title,
        sourceMime,
        structure,
        fieldCount: structure.fields.length,
        piiRemoved,
        guardReplaced,
        hasScanned: scannedPath !== null,
        createdAt: inserted!.createdAt,
        createdBy: user.fullName,
      };
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }
  });

  app.get('/api/sample-templates/:id/file', async (req, reply) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const { variant } = variantQuery.parse(req.query);

    const [row] = await sql<{ kind: SampleKind; digitalPath: string; scannedPath: string | null }[]>`
      SELECT kind, digital_path AS "digitalPath", scanned_path AS "scannedPath"
      FROM sample_templates
      WHERE id = ${id}`;
    if (!row) throw notFound('Örnek şablon');

    const targetPath = variant === 'taranmis' ? row.scannedPath : row.digitalPath;
    if (!targetPath) throw notFound('Taranmış örnek PDF');

    const stream = await storedFileStream(targetPath, 'Örnek PDF');
    reply.header('content-type', 'application/pdf');
    reply.header('content-disposition', `attachment; filename="ornek-${row.kind}-${variant}.pdf"`);
    reply.header('cache-control', 'private, no-store');
    return reply.send(stream);
  });

  app.delete('/api/sample-templates/:id', async (req) => {
    komisyon(req);
    const { id } = idParam.parse(req.params);
    const [row] = await sql<{ id: string }[]>`DELETE FROM sample_templates WHERE id = ${id} RETURNING id`;
    if (!row) throw notFound('Örnek şablon');

    const dir = path.resolve(cfg.STORAGE_DIR, 'sample-templates', id);
    await rm(dir, { recursive: true, force: true });
    return { ok: true };
  });
}
