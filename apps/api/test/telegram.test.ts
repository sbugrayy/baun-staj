import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from '../src/db.js';
import { FileTelegramClient, TelegramApiError, type TelegramClient, type TelegramUpdate } from '../src/telegram/client.js';
import { deliverPending, formatNotification, handleUpdate } from '../src/telegram/service.js';
import { ek3Xlsx, login, multipartBody, setup, TINY_PDF, validForm } from './helpers.js';

const STUDENT = 'ayse.yilmaz@ogr.balikesir.edu.tr';
const COMMISSION = 'komisyon@balikesir.edu.tr';
const NOW = new Date('2026-06-01T09:00:00Z');

class FakeBot implements TelegramClient {
  readonly kind = 'bot' as const;
  sent: { chatId: string; html: string }[] = [];
  fail: Error | null = null;
  async sendMessage(chatId: string, html: string) {
    if (this.fail) throw this.fail;
    this.sent.push({ chatId, html });
  }
  async getUpdates() {
    return [];
  }
  async getMe() {
    return { username: 'baun_staj_bot' };
  }
  last(chatId: string) {
    return this.sent.filter((m) => m.chatId === chatId).at(-1)?.html ?? '';
  }
}

const msg = (chatId: string | number, text: string): TelegramUpdate => ({
  update_id: 1,
  message: { message_id: 1, text, chat: { id: chatId, type: 'private' }, from: { id: 1, username: 'ayse_y' } },
});

async function createWithDocs(app: FastifyInstance, cookie: string, form = validForm) {
  const res = await app.inject({ method: 'POST', url: '/api/applications', headers: { cookie }, payload: { form, kvkkConsent: true } });
  const id = res.json().id as string;
  for (const [kind, name, buf, mime] of [
    ['ek1', 'ek1.pdf', TINY_PDF, 'application/pdf'],
    ['ek3', 'ek3.xlsx', await ek3Xlsx(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ] as const) {
    const m = multipartBody(name, buf, mime);
    await app.inject({ method: 'POST', url: `/api/applications/${id}/documents/${kind}`, headers: { cookie, ...m.headers }, payload: m.payload });
  }
  return id;
}

describe('Telegram bildirimleri (bot)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  const bot = new FakeBot();
  beforeAll(async () => ({ app, sql } = await setup({ telegram: bot })));
  afterAll(async () => {
    await app.close();
    await sql.end();
  });
  beforeEach(() => {
    bot.fail = null;
  });

  it('bağlantı kodu üretir ve /start KOD ile hesabı bağlar; kod ikinci kez kullanılamaz', async () => {
    const cookie = await login(app, STUDENT);
    const st = await app.inject({ method: 'GET', url: '/api/telegram', headers: { cookie } });
    expect(st.json()).toMatchObject({ mode: 'bot', linked: false, botUsername: 'baun_staj_bot' });

    const link = (await app.inject({ method: 'POST', url: '/api/telegram/link', headers: { cookie } })).json();
    expect(link.code).toMatch(/^[A-Z2-9]{8}$/);
    expect(link.deepLink).toBe(`https://t.me/baun_staj_bot?start=${link.code}`);

    await handleUpdate(sql, bot, msg(111, `/start ${link.code}`), NOW);
    expect(bot.last('111')).toContain('Ayşe Yılmaz');
    const after = (await app.inject({ method: 'GET', url: '/api/telegram', headers: { cookie } })).json();
    expect(after).toMatchObject({ linked: true, username: 'ayse_y' });

    await handleUpdate(sql, bot, msg(222, `/start ${link.code}`), NOW);
    expect(bot.last('222')).toContain('geçersiz');
  });

  it('süresi dolmuş kodu reddeder; kodsuz /start yardım gösterir', async () => {
    const cookie = await login(app, 'mehmet.kaya@ogr.balikesir.edu.tr');
    const { code } = (await app.inject({ method: 'POST', url: '/api/telegram/link', headers: { cookie } })).json();
    await handleUpdate(sql, bot, msg(333, `/start ${code}`), new Date(NOW.getTime() + 16 * 60_000));
    expect(bot.last('333')).toContain('süresi dolmuş');
    await handleUpdate(sql, bot, msg(333, '/start'), NOW);
    expect(bot.last('333')).toContain('/durum');
  });

  it('AI ret gerekçesi, ön kontrol geçişi ve komisyon kararı Telegram\'a gider', async () => {
    const cookie = await login(app, STUDENT);
    const bad = await createWithDocs(app, cookie, { ...validForm, internshipNo: 'II', startDate: '2026-07-08', endDate: '2026-08-03' });
    expect((await app.inject({ method: 'POST', url: `/api/applications/${bad}/submit`, headers: { cookie } })).json().status).toBe('ai_geri_cevirdi');

    const [queued] = await sql`SELECT telegram_status FROM notifications WHERE link = ${'/basvurular/' + bad} ORDER BY created_at DESC LIMIT 1`;
    expect(queued!.telegram_status).toBe('bekliyor');

    await deliverPending(sql, bot, { publicUrl: 'http://157.173.119.163:8080' });
    const rej = bot.last('111');
    expect(rej).toContain('<b>Başvurunuz ön kontrolde geri çevrildi</b>');
    expect(rej).toContain('15.07.2026'); // T02 bulgusunun gerekçesi
    expect(rej).toContain(`href="http://157.173.119.163:8080/basvurular/${bad}"`);

    const good = await createWithDocs(app, cookie);
    await app.inject({ method: 'POST', url: `/api/applications/${good}/submit`, headers: { cookie } });
    await deliverPending(sql, bot);
    expect(bot.last('111')).toContain('ön kontrolden geçti');

    const kcookie = await login(app, COMMISSION);
    await app.inject({
      method: 'POST',
      url: `/api/applications/${good}/decision`,
      headers: { cookie: kcookie },
      payload: { decision: 'duzeltme', note: 'Firma adresini <tam> yazın' },
    });
    await deliverPending(sql, bot);
    const dec = bot.last('111');
    expect(dec).toContain('Komisyon düzeltme istedi');
    expect(dec).toContain('Firma adresini &lt;tam&gt; yazın');

    const [n] = await sql`SELECT telegram_status, telegram_sent_at FROM notifications WHERE link = ${'/basvurular/' + good} ORDER BY created_at DESC LIMIT 1`;
    expect(n!.telegram_status).toBe('gonderildi');
  });

  it('Telegram bağlı olmayan kullanıcının bildirimi kuyruğa girmez', async () => {
    const [n] = await sql`
      SELECT n.telegram_status FROM notifications n JOIN users u ON u.id = n.user_id
      WHERE u.email = ${COMMISSION} ORDER BY n.created_at DESC LIMIT 1`;
    expect(n!.telegram_status).toBe('yok');
  });

  it('geçici hatada yeniden dener, bot engellenince bağlantıyı kaldırır', async () => {
    const cookie = await login(app, STUDENT);
    bot.fail = new TelegramApiError(502, 'Bad Gateway');
    await app.inject({ method: 'POST', url: '/api/telegram/test', headers: { cookie } });
    await deliverPending(sql, bot);
    const [r1] = await sql`SELECT id, telegram_status, telegram_attempts, telegram_next_at > now() AS later FROM notifications WHERE title = 'Telegram bağlantı testi'`;
    expect(r1).toMatchObject({ telegram_status: 'bekliyor', telegram_attempts: 1, later: true });

    await sql`UPDATE notifications SET telegram_next_at = now() WHERE id = ${r1!.id}`;
    bot.fail = new TelegramApiError(403, 'Forbidden: bot was blocked by the user');
    await deliverPending(sql, bot);
    const [r2] = await sql`SELECT telegram_status, telegram_error FROM notifications WHERE id = ${r1!.id}`;
    expect(r2!.telegram_status).toBe('hata');
    expect((await app.inject({ method: 'GET', url: '/api/telegram', headers: { cookie } })).json().linked).toBe(false);
  });

  it('/durum başvuruları listeler, /ayril bağlantıyı kaldırır', async () => {
    const cookie = await login(app, STUDENT);
    const { code } = (await app.inject({ method: 'POST', url: '/api/telegram/link', headers: { cookie } })).json();
    await handleUpdate(sql, bot, msg(111, code), NOW); // komut yazmadan yalnız kod da kabul edilir
    await handleUpdate(sql, bot, msg(111, '/durum'), NOW);
    expect(bot.last('111')).toContain('Komisyon düzeltme istedi');
    await handleUpdate(sql, bot, msg(111, '/ayril'), NOW);
    expect(bot.last('111')).toContain('Bağlantı kaldırıldı');
    await app.inject({ method: 'POST', url: '/api/telegram/test', headers: { cookie } }).then((r) => expect(r.statusCode).toBe(409));
  });

  it('başlık ve gövdedeki HTML kaçışlanır', () => {
    expect(formatNotification({ title: 'A & B', body: '<script>', link: null })).toBe('<b>A &amp; B</b>\n\n&lt;script&gt;');
  });
});

describe('Telegram bildirimleri (bot anahtarı yok)', () => {
  let app: FastifyInstance;
  let sql: Sql;
  let storage: string;
  beforeAll(async () => {
    ({ app, sql, storage } = await setup());
  });
  afterAll(async () => {
    await app.close();
    await sql.end();
  });

  it('bağlantı arayüzden benzetilir, mesajlar outbox dosyasına yazılır', async () => {
    const cookie = await login(app, STUDENT);
    const link = (await app.inject({ method: 'POST', url: '/api/telegram/link', headers: { cookie } })).json();
    expect(link).toMatchObject({ mode: 'dosya', deepLink: null });
    const st = await app.inject({ method: 'POST', url: '/api/telegram/mock-start', headers: { cookie }, payload: { code: link.code } });
    expect(st.json().linked).toBe(true);

    await app.inject({ method: 'POST', url: '/api/telegram/test', headers: { cookie } });
    await deliverPending(sql, new FileTelegramClient(storage));
    const lines = (await readFile(path.join(storage, 'telegram-outbox.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.at(-1).html).toContain('Telegram bağlantı testi');
    const [n] = await sql`SELECT telegram_status FROM notifications WHERE title = 'Telegram bağlantı testi'`;
    expect(n!.telegram_status).toBe('kaydedildi');
  });
});
