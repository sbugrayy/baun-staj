/** Yarım kalan bir iş (sunucu yeniden başladı) en çok bu kadar kez yeniden denenir. */
const MAX_ATTEMPTS = 3;

export interface JobQueueOptions {
  /** Bir işin toplam süre sınırı (ms). */
  timeoutMs: number;
  /** Aynı anda çalışan en çok iş. */
  concurrency: number;
  log?: { warn(obj: unknown, msg?: string): void; info(obj: unknown, msg?: string): void };
}

export interface QueueJob {
  id: string;
  /** İşin sahiplik belirteci: sonuç yalnız kayıttaki başlama zamanı hâlâ buysa yazılır. */
  startedAt: Date;
  attempts: number;
}

/** Kullanıcıya olduğu gibi gösterilebilecek iş hatası. */
export class JobError extends Error {}
class TimeoutError extends Error {}

/**
 * Veritabanı satırlarını iş kaydı olarak kullanan kuyruk; ayrı bir kuyruk kütüphanesi (pg-boss) gerekmez.
 * Sunucu yeniden başlarsa `start()` yarım kalan işleri yeniden alır.
 */
export abstract class JobQueue<J extends QueueJob, R> {
  private running = 0;
  /** İşçiler doluyken gelen kick: tam o sırada kuyruğu boş görüp çıkan işçi yeni işi kaçırmasın. */
  private kicked = false;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private idleWaiters: (() => void)[] = [];
  /** Şu an işlenen işler; kapanışta kuyruğa geri bırakılır. */
  private readonly active = new Set<J>();
  /** Bir iş bu süreden uzun 'başladı' görünüyorsa sahibi ölmüştür (sunucu yeniden başladı), yeniden alınır. */
  protected readonly staleMs: number;

  /** @param label Hata metinlerinde işin adı, ör. "Ön kontrol". */
  constructor(
    private readonly label: string,
    protected readonly opts: JobQueueOptions,
  ) {
    this.staleMs = opts.timeoutMs + 120_000;
  }

  /** Sıradaki işi sahiplenir (started_at = şimdi, attempts + 1). */
  protected abstract claim(): Promise<J | undefined>;
  protected abstract execute(job: J): Promise<R>;
  /** Sonucu yazar; iş artık bu işçinin değilse hiçbir şey yazmamalı. */
  protected abstract finish(job: J, result: R): Promise<void>;
  /** İşi `reason` ile başarısız kapatır; iş artık bu işçinin değilse hiçbir şey yazmamalı. */
  protected abstract fail(job: J, reason: string): Promise<void>;
  /** İşi başlamamış hâline döndürür (sunucu kapanıyor). */
  protected abstract release(job: J): Promise<void>;

  /** Yarım kalan işleri alır ve dakikada bir kuyruğu yoklar (yalnız sunucuda; testlerde kick yeterli). */
  start(): void {
    this.timer = setInterval(() => this.kick(), 60_000);
    this.kick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    // Yeni sunucu yarım işi hemen alabilsin: bırakılmazsa kullanıcı zaman aşımı süresi (30 dk) kadar bekler.
    // Bu işçinin geç sonucu yazılmaz, çünkü başlama zamanı artık değişmiştir.
    for (const job of this.active) await this.release(job);
  }

  /** Kuyruktaki işleri işletir; boş yer kadar işçi açar. */
  kick(): void {
    if (this.stopped) return;
    if (this.running >= this.opts.concurrency) this.kicked = true;
    while (this.running < this.opts.concurrency) {
      this.running++;
      void this.work().finally(() => {
        this.running--;
        if (this.kicked) {
          this.kicked = false;
          this.kick();
        }
        if (this.running === 0) for (const w of this.idleWaiters.splice(0)) w();
      });
    }
  }

  /** Çalışan iş kalmayınca çözülür (testler ve kapanış için). */
  idle(): Promise<void> {
    if (this.running === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private async work(): Promise<void> {
    while (!this.stopped) {
      let job: J | undefined;
      try {
        job = await this.claim();
      } catch (err) {
        this.opts.log?.warn({ err }, `${this.label} kuyruğu okunamadı`);
        return;
      }
      if (!job) return;
      this.active.add(job);
      try {
        await this.process(job);
      } catch (err) {
        this.opts.log?.warn({ err, jobId: job.id }, `${this.label} hatası kaydedilemedi`);
      } finally {
        this.active.delete(job);
      }
    }
  }

  private async process(job: J): Promise<void> {
    if (job.attempts > MAX_ATTEMPTS) {
      await this.fail(job, `${this.label} ${MAX_ATTEMPTS} denemede tamamlanamadı.`);
      return;
    }
    try {
      await this.finish(job, await this.withTimeout(this.execute(job)));
    } catch (err) {
      this.opts.log?.warn({ err, jobId: job.id }, `${this.label} işi başarısız`);
      await this.fail(
        job,
        err instanceof TimeoutError
          ? `${this.label} ${Math.round(this.opts.timeoutMs / 60_000)} dakikada tamamlanamadı (zaman aşımı).`
          : err instanceof JobError
            ? err.message
            : `${this.label} sırasında beklenmeyen bir hata oluştu.`,
      );
    }
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    let t: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      t = setTimeout(() => reject(new TimeoutError()), this.opts.timeoutMs);
    });
    return Promise.race([p, timeout]).finally(() => clearTimeout(t));
  }
}
