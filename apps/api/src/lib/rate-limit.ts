import { HttpError } from './http.js';

/**
 * Bellekte tutulan deneme sayacı (API tek süreçtir; yeniden başlayınca sıfırlanır). Deneme, parola
 * hesaplanmadan ÖNCE sayılır; böylece aynı anda gönderilen istekler sınırı aşamaz.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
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
      throw new HttpError(429, `Çok fazla deneme yapıldı. ${Math.ceil((cur.resetAt - now) / 60_000)} dakika sonra yeniden deneyin.`);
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
