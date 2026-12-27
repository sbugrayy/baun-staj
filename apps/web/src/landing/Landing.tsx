import { gunAdi } from '@baun-staj/shared';
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ThemeButton } from '../components/ThemeButton';
import { useTheme } from '../theme';
import { Logo } from '../components/Logo';
import { Marquee } from '../components/ucuncu-taraf/Marquee';
import ek1 from './belgeler/ek1.webp';
import cover from './belgeler/defter-kapak.webp';
import page from './belgeler/defter-sayfa.webp';
import type { CalendarScene } from './calendar-scene';
import { FlatCalendar } from './FlatCalendar';
import { buildCalendar, defaultStart, startProblem } from './internship-calendar';
import './landing.css';

const ScrollReveal = lazy(() => import('../components/ucuncu-taraf/ScrollReveal'));

const PROMISE =
  'Ön kontrol başvurunuzu kabul etmez, yalnız hata arar. Bulduğu her hatanın gerekçesini yazar. Katılmıyorsanız itiraz edersiniz. Son kararı her zaman Staj Komisyonu verir.';

const PAPERS = ['EK-1 Yaz stajı kabul formu', 'EK-1A Dönem içi staj kabul formu', 'EK-2 Ücretli staj', 'EK-3 SGK bilgileri', 'Transkript', 'Staj defteri', 'Sicil fişi'];

const longDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Sayfa çok uzun ve yolda sabitlenen bölümler var: kaydırarak değil, doğrudan en üste döner. */
const backToTop = () => {
  window.scrollTo({ top: 0, behavior: 'instant' });
  // Telefonda klavye kendiliğinden açılmasın
  if (window.matchMedia('(hover: hover)').matches) document.querySelector<HTMLInputElement>('.login-card input')?.focus({ preventScroll: true });
};

/** Giriş yapmamış kişinin gördüğü sayfa. Giriş formu ilk ekrandadır; aşağısı sürecin nasıl işlediğini gösterir. */
export function Landing({ login }: { login: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CalendarScene | null>(null);
  const [animated, setAnimated] = useState(false);
  const theme = useTheme();
  const [start, setStart] = useState(defaultStart);
  const [saturday, setSaturday] = useState(false);

  const problem = startProblem(start);
  // Geçersiz tarihte son geçerli takvim ekranda kalır
  const lastValid = useRef(start);
  if (!problem) lastValid.current = start;
  const calendar = useMemo(() => buildCalendar(lastValid.current, saturday), [lastValid.current, saturday]);

  useEffect(() => {
    if (reducedMotion()) return;
    let stop: (() => void) | undefined;
    let left = false;
    import('./effects')
      .then((m) => m.startEffects(root.current!, () => left))
      .then((fx) => {
        if (left) return fx.stop();
        stop = fx.stop;
        setScene(fx.scene);
        setAnimated(true);
      })
      .catch(() => {}); // hareket paketi inmese de sayfa çalışır
    return () => {
      left = true;
      stop?.();
    };
  }, []);

  useEffect(() => scene?.setTheme(theme), [scene, theme]);
  useEffect(() => scene?.setCalendar(calendar), [scene, calendar]);

  return (
    <div className="landing" ref={root}>
      <div className="stage">
        <div className="stage-sky" aria-hidden="true">
          <div className="stage-canvas" />
        </div>
        <div className="stage-front">
          <div className="hero">
            <header className="hero-brand">
              <Logo />
              <span>
                <strong>Staj Sistemi</strong>
                <small>Balıkesir Üniversitesi Bilgisayar Mühendisliği</small>
              </span>
              <ThemeButton className="hero-theme" />
            </header>
            <div className="hero-text">
              <h1>Zorunlu stajınız, tek dosyada.</h1>
              <p>Başvurudan sicil fişine kadar bütün evrak, tarih ve kararlar burada yürür.</p>
            </div>
            <div className="login-card">
              {login}
            </div>
          </div>

          <section className="calc" aria-labelledby="calc-title">
            <div className="calc-sticky">
              <div className="calc-flat" style={{ '--rows': calendar.days.length / 7 } as CSSProperties}>
                <FlatCalendar days={calendar.days} />
              </div>
              <div className="calc-panel">
                <h2 id="calc-title">Staj tam 20 iş günüdür</h2>
                <p>Pazar ve resmi tatiller sayılmaz. Başlangıcı seçin, stajınızın hangi gün biteceğini görün.</p>
                <div className="calc-fields">
                  <label>
                    Staja başlama günü
                    <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={saturday} onChange={(e) => setSaturday(e.target.checked)} />
                    İşyerim Cumartesi de çalışıyor
                  </label>
                </div>
                <div className="calc-result" aria-live="polite">
                  {problem ? (
                    <p className="calc-problem">{problem}</p>
                  ) : (
                    <>
                      <p className="calc-end">
                        {longDate(calendar.end)} {gunAdi(calendar.end)} biter
                      </p>
                      <p>
                        {calendar.skipped.length > 0
                          ? `Sayılmayan resmi tatil: ${calendar.skipped.map((h) => `${longDate(h.date).replace(/ \d{4}$/, '')} ${h.name}`).join(', ')}.`
                          : 'Bu aralıkta iş gününe denk gelen resmi tatil yok.'}
                      </p>
                    </>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <section className="promise">
        <img className="drift d1" data-speed="0.9" data-from="-10" data-to="-3" src={ek1} alt="" width="880" height="1245" loading="lazy" />
        <img className="drift d2" data-speed="0.35" data-from="7" data-to="12" src={cover} alt="" width="880" height="1245" loading="lazy" />
        <img className="drift d3" data-speed="1.5" data-from="4" data-to="-6" src={page} alt="" width="880" height="1245" loading="lazy" />
        <div className="promise-text">
          {animated ? (
            <Suspense fallback={<h2 className="scroll-reveal">{PROMISE}</h2>}>
              <ScrollReveal baseRotation={0} baseOpacity={0.14} blurStrength={3} rotationEnd="center center" wordAnimationEnd="bottom 62%">
                {PROMISE}
              </ScrollReveal>
            </Suspense>
          ) : (
            <h2 className="scroll-reveal">{PROMISE}</h2>
          )}
        </div>
      </section>

      <section className="route" aria-labelledby="route-title">
        <div className="route-pin">
          <h2 id="route-title">Evrakınızın yolu</h2>
          <div className="route-line" aria-hidden="true">
            <span />
          </div>
          <ol className="route-track">
            <li>
              <div className="route-copy">
                <h3>Başvuru</h3>
                <p>Bilgilerinizi girin, işyerinin imzaladığı EK-1 formunu ve EK-3 tablosunu yükleyin.</p>
              </div>
              <div className="route-art">
                <img src={ek1} alt="Doldurulmuş örnek EK-1 staj kabul formu" width="880" height="1245" loading="lazy" />
              </div>
            </li>
            <li>
              <div className="route-copy">
                <h3>Ön kontrol</h3>
                <p>Yapay zekâ formu okur; tarih, gün sayısı, imza ve doküman numarasına bakar. Sonuç bildirimle gelir.</p>
              </div>
              <div className="route-art checks-art">
                <ul>
                  <li className="ok">Başlangıç günü Pazartesi</li>
                  <li className="ok">20 iş günü tarihlerle uyuşuyor</li>
                  <li className="no">İşyeri kaşesi okunmuyor</li>
                  <li className="ok">Form güncel şablonda</li>
                </ul>
              </div>
            </li>
            <li>
              <div className="route-copy">
                <h3>Komisyon kararı</h3>
                <p>Staj Komisyonu başvuruyu onaylar, düzeltme ister ya da gerekçesiyle reddeder.</p>
              </div>
              <div className="route-art">
                <img src={ek1} alt="" width="880" height="1245" loading="lazy" />
                <span className="stamp" aria-hidden="true">
                  Onaylandı
                </span>
              </div>
            </li>
            <li>
              <div className="route-copy">
                <h3>Staj bürosu</h3>
                <p>Onaylı formunuz SGK girişi için fakülte staj bürosuna gider. İmzalı EK-1 size geri döner.</p>
              </div>
              <div className="route-art sheet-art" aria-hidden="true">
                <table>
                  <tbody>
                    {['Ayşe Yılmaz', 'Mehmet Kaya', 'Zeynep Demir', 'Elif Şahin'].map((n, i) => (
                      <tr key={n}>
                        <td>{i + 1}</td>
                        <td>{n}</td>
                        <td>20 gün</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </li>
            <li>
              <div className="route-copy">
                <h3>Staj defteri</h3>
                <p>Staj bitince defterinizi PDF olarak yükleyin. Son gün, staj bitişinden sonraki ilk 31 Ekim.</p>
              </div>
              <div className="route-art book-art">
                <img src={page} alt="" width="880" height="1245" loading="lazy" />
                <img src={cover} alt="Örnek staj defteri kapağı" width="880" height="1245" loading="lazy" />
              </div>
            </li>
            <li>
              <div className="route-copy">
                <h3>Sicil fişi</h3>
                <p>İşyeriniz fişi kapalı zarfla verir. Zarfı açmadan komisyona teslim edin, stajınız tamamlansın.</p>
              </div>
              <div className="route-art" aria-hidden="true">
                <svg className="envelope" viewBox="0 0 440 290">
                  <rect x="4" y="4" width="432" height="282" rx="10" />
                  <path d="M6 10 L220 168 L434 10" />
                  <circle cx="220" cy="166" r="40" />
                  <text x="220" y="173" textAnchor="middle">
                    KAPALI
                  </text>
                </svg>
              </div>
            </li>
          </ol>
        </div>
      </section>

      <footer className="landing-foot">
        <Marquee>
          {PAPERS.map((p) => (
            <span key={p}>{p}</span>
          ))}
        </Marquee>
        <div className="foot-row">
          <p>Hesabınızı bölümün sistem yöneticisi açar.</p>
          <button type="button" className="btn" onClick={backToTop}>
            Girişe dön
          </button>
        </div>
      </footer>
    </div>
  );
}
