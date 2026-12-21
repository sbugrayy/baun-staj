import { rm, stat } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { seedDemoClosings } from '../src/lib/demo-closings.js';
import { MockProvider } from '../src/llm/mock.js';
import { setup } from './helpers.js';

describe('örnek bitmiş stajlar', () => {
  let sql: Sql;
  let storage: string;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const s = await setup({ today: '2026-12-17' });
    sql = s.sql;
    storage = s.storage;
    close = async () => {
      await s.app.close();
      await sql.end();
    };
  });
  afterAll(() => close());

  it('eksiksiz ve kusurlu defteri, sicil fişini ekler; ikinci çalıştırmada tekrar eklemez', async () => {
    expect(await seedDemoClosings(sql, storage, new MockProvider())).toBe(2);
    expect(await seedDemoClosings(sql, storage, new MockProvider())).toBe(0);
    const rows = await sql<{ name: string; codes: string[]; days: number; ev: boolean }[]>`
      SELECT u.full_name AS name, l.status,
             ARRAY(SELECT w->>'code' FROM jsonb_array_elements(r.report->'analysis'->'warnings') w WHERE w->>'severity' = 'uyari') AS codes,
             (r.report->'analysis'->>'validEntryDays')::int AS days,
             EXISTS (SELECT 1 FROM evaluation_forms e WHERE e.application_id = a.id) AS ev
      FROM logbooks l JOIN applications a ON a.id = l.application_id JOIN users u ON u.id = a.student_id
      JOIN logbook_reviews r ON r.logbook_id = l.id ORDER BY u.full_name`;
    expect(rows).toEqual([
      expect.objectContaining({ name: 'Can Öztürk', codes: ['D03', 'D05', 'D06', 'D07'], days: 17, ev: true }),
      expect.objectContaining({ name: 'Mehmet Kaya', codes: [], days: 20, ev: true }),
    ]);
    const ev = await sql<{ codes: string[] }[]>`
      SELECT ARRAY(SELECT w->>'code' FROM jsonb_array_elements(e.ai_report->'warnings') w) AS codes
      FROM evaluation_forms e JOIN applications a ON a.id = e.application_id JOIN users u ON u.id = a.student_id ORDER BY u.full_name`;
    expect(ev.map((r) => r.codes)).toEqual([['E03', 'E04', 'E06'], []]);
    const [pending] = await sql`SELECT count(*)::int AS n FROM applications a WHERE NOT EXISTS (SELECT 1 FROM bureau_dispatch_items i WHERE i.application_id = a.id)`;
    expect(pending!.n).toBe(0);
  });

  it('kaybolan dosyaları yeniden yazar ve defteri yeniden inceler; örnek olmayan kayda dokunmaz', async () => {
    const paths = await sql<{ p: string }[]>`
      SELECT storage_path AS p FROM logbooks UNION ALL SELECT storage_path FROM evaluation_forms
      UNION ALL SELECT storage_path FROM application_documents`;
    for (const { p } of paths) await rm(p, { force: true });
    const [lb] = await sql<{ id: string }[]>`SELECT l.id FROM logbooks l JOIN applications a ON a.id = l.application_id JOIN users u ON u.id = a.student_id WHERE u.full_name = 'Can Öztürk'`;
    const before = await sql`SELECT count(*)::int AS n FROM logbook_reviews WHERE logbook_id = ${lb!.id}`;
    // Mehmet'in kaydı seed'in eklediği değilmiş gibi: notu sil
    await sql`UPDATE application_events SET note = NULL WHERE type = 'olusturuldu' AND application_id IN
              (SELECT a.id FROM applications a JOIN users u ON u.id = a.student_id WHERE u.full_name = 'Mehmet Kaya')`;
    expect(await seedDemoClosings(sql, storage, new MockProvider())).toBe(0);
    const files = await sql<{ name: string; p: string }[]>`
      SELECT u.full_name AS name, x.p FROM (
        SELECT application_id, storage_path AS p FROM logbooks UNION ALL SELECT application_id, storage_path FROM evaluation_forms
        UNION ALL SELECT application_id, storage_path FROM application_documents) x
      JOIN applications a ON a.id = x.application_id JOIN users u ON u.id = a.student_id`;
    const exists = async (p: string) => !!(await stat(p).catch(() => null));
    for (const f of files) expect(await exists(f.p), `${f.name} ${f.p}`).toBe(f.name === 'Can Öztürk');
    const after = await sql`SELECT count(*)::int AS n FROM logbook_reviews WHERE logbook_id = ${lb!.id}`;
    expect(after[0]!.n).toBe(before[0]!.n + 1);
  });
});
