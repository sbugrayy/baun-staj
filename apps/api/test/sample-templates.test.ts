import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import type { TemplateStructure } from '../src/llm/types.js';
import { guardStructure, scrubPii } from '../src/sample-templates/extract.js';
import { login, setup } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function makeTestDocx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>ZORUNLU STAJ KABUL FORMU</w:t></w:r></w:p>
    <w:p><w:r><w:t>Adı Soyadı: Ali Gerçekmiş</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>T.C. Kimlik No</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>29876543206</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Öğrenci No: 202199912345</w:t></w:r></w:p>
    <w:p>
      <w:r>
        <w:drawing>
          <w:txbxContent>
            <w:p><w:r><w:t>İşletme Adı: Gerçek Holding A.Ş.</w:t></w:r></w:p>
          </w:txbxContent>
        </w:drawing>
      </w:r>
    </w:p>
  </w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

function multipartWithKind(kind: string, filename: string, content: Buffer, mime: string) {
  const boundary = '----sablon' + Math.random().toString(16).slice(2);
  const kindPart = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\n${kind}\r\n`,
  );
  const fileHead = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([kindPart, fileHead, content, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('scrubPii ve guardStructure birim testleri', () => {
  it('TCKN, telefon, e-posta, IBAN, öğrenci no ve tarihleri maskeler ve sayıyı doğru döndürür', () => {
    const raw = [
      'T.C. Kimlik No: 29876543206',
      'Telefon: 0 532 123 45 67 ve +90 542 987 65 43',
      'E-posta: ali.gercek@ogr.balikesir.edu.tr',
      'IBAN: TR33 0006 1005 1978 6457 8413 26',
      'Öğrenci No: 202199912345',
      'Tarih: 05.07.2026 - 31/07/2026',
    ].join('\n');

    const res = scrubPii(raw);
    expect(res.text).toContain('[TC_KIMLIK]');
    expect(res.text).toContain('[TELEFON]');
    expect(res.text).toContain('[E_POSTA]');
    expect(res.text).toContain('[IBAN]');
    expect(res.text).toContain('[NUMARA]');
    expect(res.text).toContain('[TARIH]');

    expect(res.text).not.toContain('29876543206');
    expect(res.text).not.toContain('532 123');
    expect(res.text).not.toContain('542 987');
    expect(res.text).not.toContain('ali.gercek@ogr.balikesir.edu.tr');
    expect(res.text).not.toContain('TR33 0006');
    expect(res.text).not.toContain('202199912345');
    expect(res.text).not.toContain('05.07.2026');
    expect(res.text).not.toContain('31/07/2026');

    // 1 TCKN + 2 telefon + 1 e-posta + 1 IBAN + 1 öğrenci no + 2 tarih = 8
    expect(res.removed).toBe(8);
  });

  it('guardStructure özgün metinden sızan değer ve paragrafları sahte metinle değiştirir', () => {
    const original = 'Adı Soyadı: Ali Gerçekmiş\nBugün şirkette müşteri fatura ekranını kodladım.';
    const leaked: TemplateStructure = {
      title: 'STAJ BELGESİ',
      headings: ['STAJ BELGESİ'],
      fields: [{ label: 'Adı Soyadı', sample: 'Ali Gerçekmiş' }],
      paragraphs: ['Bugün şirkette müşteri fatura ekranını kodladım.'],
    };

    const guarded = guardStructure(leaked, original);
    expect(guarded.replaced).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(guarded.structure)).not.toContain('Ali Gerçekmiş');
    expect(JSON.stringify(guarded.structure)).not.toContain('müşteri fatura');
    expect(guarded.structure.fields[0]?.label).toBe('Adı Soyadı');
    expect(guarded.structure.fields[0]?.sample).toBe('Deniz Örnek');
  });
});

describe('örnek belge şablonu uçları (MockProvider)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let storage: string;
  let studentCookie: string;
  let commissionCookie: string;
  let createdId: string;

  beforeAll(async () => {
    ({ app, sql, storage } = await setup());
    studentCookie = await login(app, STUDENT);
    commissionCookie = await login(app, COMMISSION);
  });

  afterAll(async () => {
    await app.close();
    await sql.end();
    await rm(storage, { recursive: true, force: true });
  });

  it('komisyon DOCX yükler: kişisel bilgiler ayıklanır, ham dosya saklanmaz, örnek PDF indirilir', async () => {
    const docx = await makeTestDocx();
    const mp = multipartWithKind('ek1', 'Ali_Gercekmis_EK1.docx', docx, DOCX_MIME);

    const upload = await app.inject({
      method: 'POST',
      url: '/api/sample-templates',
      headers: { cookie: commissionCookie, ...mp.headers },
      payload: mp.payload,
    });

    expect(upload.statusCode, upload.body).toBe(200);
    const body = upload.json() as {
      id: string;
      kind: string;
      title: string;
      structure: TemplateStructure;
      fieldCount: number;
      piiRemoved: number;
      guardReplaced: number;
      hasScanned: boolean;
      createdAt: string;
      createdBy: string;
    };
    createdId = body.id;

    // Yanıt yapısında gerçek kişisel veriler ve özgün dosya adı hiç geçmez
    const respJson = JSON.stringify(body);
    expect(respJson).not.toContain('Ali Gerçekmiş');
    expect(respJson).not.toContain('Ali_Gercekmis');
    expect(respJson).not.toContain('29876543206');
    expect(respJson).not.toContain('202199912345');
    expect(respJson).not.toContain('Gerçek Holding');

    // Resmi etiketler korunur
    expect(body.structure.fields.some((f) => f.label === 'Adı Soyadı')).toBe(true);
    expect(body.piiRemoved).toBeGreaterThanOrEqual(2);

    // Veritabanı satırında da kişisel veri ve özgün dosya adı yok
    const [dbRow] = await sql`SELECT * FROM sample_templates WHERE id = ${createdId}`;
    expect(dbRow).toBeDefined();
    const dbJson = JSON.stringify(dbRow);
    expect(dbJson).not.toContain('Ali Gerçekmiş');
    expect(dbJson).not.toContain('Ali_Gercekmis');
    expect(dbJson).not.toContain('29876543206');
    expect(dbJson).not.toContain('202199912345');

    // STORAGE_DIR altında yalnız ornek-dijital.pdf (ve varsa ornek-taranmis.pdf) bulunur; ham DOCX yoktur
    const tplDir = path.join(storage, 'sample-templates', createdId);
    const files = await readdir(tplDir);
    expect(files).toContain('ornek-dijital.pdf');
    for (const f of files) {
      expect(['ornek-dijital.pdf', 'ornek-taranmis.pdf']).toContain(f);
    }

    // Liste ve detay uçları çalışır
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/sample-templates',
      headers: { cookie: commissionCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { id: string }[]).some((x) => x.id === createdId)).toBe(true);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/sample-templates/${createdId}`,
      headers: { cookie: commissionCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect((detailRes.json() as { structure: TemplateStructure }).structure.fields.length).toBeGreaterThan(0);

    // Dijital örnek PDF indirilir
    const dlRes = await app.inject({
      method: 'GET',
      url: `/api/sample-templates/${createdId}/file?variant=dijital`,
      headers: { cookie: commissionCookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['content-type']).toContain('application/pdf');
    expect(dlRes.headers['content-disposition']).toContain('ornek-ek1-dijital.pdf');
    expect(dlRes.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('öğrenci örnek belge uçlarına erişemez (403)', async () => {
    const docx = await makeTestDocx();
    const mp = multipartWithKind('ek1', 'ornek.docx', docx, DOCX_MIME);

    const listRes = await app.inject({ method: 'GET', url: '/api/sample-templates', headers: { cookie: studentCookie } });
    expect(listRes.statusCode).toBe(403);

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/sample-templates',
      headers: { cookie: studentCookie, ...mp.headers },
      payload: mp.payload,
    });
    expect(postRes.statusCode).toBe(403);

    const fileRes = await app.inject({
      method: 'GET',
      url: `/api/sample-templates/${createdId}/file?variant=dijital`,
      headers: { cookie: studentCookie },
    });
    expect(fileRes.statusCode).toBe(403);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/sample-templates/${createdId}`,
      headers: { cookie: studentCookie },
    });
    expect(delRes.statusCode).toBe(403);
  });

  it('silme sonrası veritabanı kaydı ve klasör tamamen kaldırılır', async () => {
    const tplDir = path.join(storage, 'sample-templates', createdId);
    expect(existsSync(tplDir)).toBe(true);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/sample-templates/${createdId}`,
      headers: { cookie: commissionCookie },
    });
    expect(delRes.statusCode).toBe(200);
    expect(existsSync(tplDir)).toBe(false);

    const after = await app.inject({
      method: 'GET',
      url: `/api/sample-templates/${createdId}`,
      headers: { cookie: commissionCookie },
    });
    expect(after.statusCode).toBe(404);
  });
});
