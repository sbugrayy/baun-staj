import { HttpError } from './http.js';

const waitText = (ms: number) => (ms > 90 * 60_000 ? `${Math.ceil(ms / 3_600_000)} saat` : `${Math.ceil(ms / 60_000)} dakika`);

/**
 * Bellekte tutulan deneme sayacı (API tek süreçtir; yeniden başlayınca sıfırlanır). Deneme, parola
 * hesaplanmadan ÖNCE sayılır; böylece aynı anda gönderilen istekler sınırı aşamaz.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    /** Sınır dolunca gösterilen cümle; ardından ne zaman yeniden denenebileceği yazılır. */
    private readonly message = 'Çok fazla deneme yapıldı.',
  ) {}

  /** Sınır dolduysa 429 verir, değilse denemeyi sayar. */
  take(key: string): void {
    const now = Date.now();
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    if (cur.count >= this.max) {
      throw new HttpError(429, `${this.message} ${waitText(cur.resetAt - now)} sonra yeniden deneyin.`);
    }
    cur.count++;
  }

  /** Başarılı deneme sayılmaz. */
  release(key: string): void {
    const cur = this.hits.get(key);
    if (cur && --cur.count <= 0) this.hits.delete(key);
  }

  reset(key: string): void {
    this.hits.delete(key);
  }
}
