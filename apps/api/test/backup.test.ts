import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSql } from '../src/db.js';
import { setup, TEST_DB } from './helpers.js';

const run = promisify(execFile);
const SCRIPTS = path.resolve(import.meta.dirname, '../../../infra/yedek');

/** infra/yedek betikleri: yedek → değişiklik → geri yükleme gerçek PostgreSQL'de denenir (Docker gerekmez). */
describe('otomatik yedek ve geri yükleme', () => {
  let env: NodeJS.ProcessEnv;
  let backups: string;
  let storage: string;
  const script = (name: string, ...args: string[]) => run('bash', [path.join(SCRIPTS, name), ...args], { env });
  const list = async () => (await readdir(backups)).filter((f) => !f.startsWith('.')).sort();
  async function query<T>(fn: (sql: ReturnType<typeof createSql>) => Promise<T>): Promise<T> {
    const sql = createSql(TEST_DB);
    try {
      return await fn(sql);
    } finally {
      await sql.end();
    }
  }

  beforeAll(async () => {
    const { app, sql } = await setup();
    await app.close();
    await sql.end();
    const dir = await mkdtemp(path.join(tmpdir(), 'staj-yedek-'));
    backups = path.join(dir, 'yedekler');
    storage = path.join(dir, 'storage');
    await mkdir(path.join(storage, 'applications/a1'), { recursive: true });
    await writeFile(path.join(storage, 'applications/a1/ek1.pdf'), 'ilk hâli');
    const u = new URL(TEST_DB);
    env = {
      ...process.env,
      PGHOST: u.hostname,
      PGPORT: u.port || '5432',
      PGUSER: u.username,
      PGPASSWORD: u.password,
      PGDATABASE: u.pathname.slice(1),
      YEDEK_DIR: backups,
      DEPO_DIR: storage,
      BOS_ALAN_PAYI_MB: '1',
    };
  });

  it('yedek alır; geri yükleme veritabanını ve dosyaları o ana döndürür, öncesini de yedekler', async () => {
    await expect(script('saglik.sh')).rejects.toThrow();
    await script('yedekle.sh');
    const [name] = await list();
    expect((await readdir(path.join(backups, name!))).sort()).toEqual(['SHA256SUMS', 'dosyalar.tar.gz', 'veritabani.dump']);
    await script('saglik.sh');

    // Yedekten sonra: kayıt silinir, yeni tablo (sonraki göç) gelir, dosya değişir ve yenisi eklenir
    const users = await query(async (sql) => {
      const [n] = await sql`SELECT count(*)::int AS n FROM users`;
      await sql`DELETE FROM settings`;
      await sql`CREATE TABLE sonraki_goc (id int)`;
      return n!.n;
    });
    await writeFile(path.join(storage, 'applications/a1/ek1.pdf'), 'bozuldu');
    await writeFile(path.join(storage, 'sonradan.txt'), 'x');

    const busy = createSql(TEST_DB);
    await busy`SELECT 1`;
    await expect(script('geri-yukle.sh', name!)).rejects.toThrow(/docker compose stop api/);
    await busy.end();

    await new Promise((r) => setTimeout(r, 1100)); // yedek adları saniyeyle ayrılır
    await script('geri-yukle.sh', name!);
    expect(await readFile(path.join(storage, 'applications/a1/ek1.pdf'), 'utf8')).toBe('ilk hâli');
    expect(await readdir(storage)).toEqual(['applications']);
    await query(async (sql) => {
      const [r] = await sql`SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM settings) AS settings, to_regclass('sonraki_goc') AS yeni`;
      expect(r).toMatchObject({ users, yeni: null });
      expect(r!.settings).toBeGreaterThan(0);
    });
    expect(await list()).toHaveLength(2);
    expect((await script('geri-yukle.sh')).stdout).toContain(name!);
  });

  it('bozuk ya da olmayan yedeği geri yüklemez', async () => {
    const [name] = await list();
    const bad = path.join(backups, '2020-01-01T000000Z');
    await run('cp', ['-r', path.join(backups, name!), bad]);
    await writeFile(path.join(bad, 'veritabani.dump'), 'bozuk');
    await expect(script('geri-yukle.sh', '2020-01-01T000000Z')).rejects.toThrow(/Yedek bozuk/);
    await expect(script('geri-yukle.sh', '../storage')).rejects.toThrow(/bulunamadı/);
    await rm(bad, { recursive: true });
  });

  it('son 48 saati, 7 günü ve 4 haftayı saklar; başka klasöre dokunmaz', async () => {
    const day = (n: number) => `${new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)}T000000Z`;
    for (let i = 3; i < 60; i++) await mkdir(path.join(backups, day(i)), { recursive: true });
    await mkdir(path.join(backups, 'elle-kopya'));
    await mkdir(path.join(backups, '.gecici-yarim'));
    await script('yedekle.sh');
    const left = await list();
    expect(left).toContain('elle-kopya');
    expect(await readdir(backups)).not.toContain('.gecici-yarim');
    const old = left.filter((f) => f.endsWith('Z') && f < day(2));
    // Bugünkü yedekler 7 günün birini doldurur: kalan 6 gün + önceki 3 haftanın pazarları. Pazartesi günü bu
    // pazarlardan biri (8 gün önce) günlüklerle çakışır, bu yüzden sayı haftanın gününe göre değişir.
    const monday = (new Date().getUTCDay() + 6) % 7;
    const sundays = [monday + 1, monday + 8, monday + 15].filter((n) => n > 8);
    expect(old).toEqual([...sundays.reverse(), 8, 7, 6, 5, 4, 3].map(day));
  });

  it('yer yoksa yedek almaz; komisyona günde bir kez haber verir', async () => {
    const before = await list();
    await expect(run('bash', [path.join(SCRIPTS, 'yedekle.sh')], { env: { ...env, BOS_ALAN_PAYI_MB: '999999999' } })).rejects.toThrow(/Diskte yer yok/);
    expect(await list()).toEqual(before);
    await script('bildir.sh', "Diskte yer yok: 'boş' 1 MB");
    await script('bildir.sh', 'ikinci');
    const rows = await query((sql) => sql`SELECT n.body, u.role FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.title = 'Otomatik yedek alınamadı'`);
    expect(rows).toHaveLength(2); // iki komisyon üyesi, birer kez
    expect(rows[0]).toMatchObject({ role: 'komisyon', body: expect.stringContaining("'boş' 1 MB") });

    // 26 saatten eski son yedek sağlıksız sayılır
    const old = new Date(Date.now() - 27 * 3_600_000);
    for (const f of before) await utimes(path.join(backups, f, 'SHA256SUMS'), old, old).catch(() => {});
    await expect(script('saglik.sh')).rejects.toThrow();
  });
});
