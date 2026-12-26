import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { type CalendarScene, createCalendarScene } from './calendar-scene';

gsap.registerPlugin(ScrollTrigger);

/**
 * Dar ekran: takvimin metnin üstünde kendi yeri (.calc-flat) var. Sahne oraya gelince yapışkanlığı biter ve metinle birlikte
 * kayar; ekran (adres çubuğu, büyük yazı) ne kadar kısalırsa kısalsın takvim yazının altına girmez.
 */
function dockCalendar(scene: CalendarScene, q: <T extends HTMLElement>(s: string) => T): () => void {
  const sky = q('.stage-sky');
  const slot = q('.calc-flat');
  const text = q('.calc-panel');
  const stage = q('.stage');
  let restTop = 0;
  const trigger = ScrollTrigger.create({
    trigger: stage,
    start: 'top top',
    end: () => `+=${Math.max(1, restTop)}`,
    onUpdate: (s) => scene.setProgress(s.progress),
    onRefresh: (s) => scene.setProgress(s.progress),
  });
  const place = () => {
    const view = q('.stage-canvas').clientHeight;
    const from = stage.getBoundingClientRect().top;
    const box = slot.getBoundingClientRect();
    const content = text.getBoundingClientRect().bottom - box.top;
    const above = Math.max(24, (view - content) / 2);
    const next = Math.round(box.top - from - above);
    scene.setRest({ centerY: above + box.height / 2, width: box.width });
    if (next === restTop) return;
    restTop = next;
    sky.style.height = `${restTop + view}px`;
    trigger.refresh();
  };
  const sizes = new ResizeObserver(place);
  [q('.hero'), slot, text, q('.stage-canvas')].forEach((el) => sizes.observe(el));
  place();
  return () => {
    sizes.disconnect();
    sky.style.height = '';
    scene.setRest(null);
  };
}

/**
 * Açılış sayfasının hareketleri. Sayfa bunlar olmadan da tam okunur: paket sonradan yüklenir, "hareketi azalt" açıksa hiç
 * çağrılmaz, WebGL yoksa düz takvim yerinde kalır.
 */
export async function startEffects(root: HTMLElement, cancelled: () => boolean): Promise<{ scene: CalendarScene | null; stop: () => void }> {
  const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  let scene: CalendarScene | null = null;
  try {
    // Blokların üstündeki yazılar canvas'a çizilir; yazı tipi önce hazır olmalı
    await Promise.all([document.fonts.load('750 74px "Archivo Variable"', '1'), document.fonts.load('600 25px "Archivo Variable"', 'ğş')]);
    // Yazı tipi beklenirken sayfadan çıkıldıysa hiçbir şey kurma: geç gelen stop() yeni kurulumun sınıflarını silerdi
    if (cancelled()) return { scene: null, stop: () => {} };
    scene = createCalendarScene(q('.stage-canvas'));
    root.classList.add('has-3d');
  } catch {
    // WebGL yok: düz takvim kalır
  }

  const mm = gsap.matchMedia(root);
  root.classList.add('has-fx');
  mm.add({ wide: '(min-width: 900px)', narrow: '(max-width: 899px)' }, (ctx) => {
    const wide = ctx.conditions!.wide!;

    const undock = scene && !wide ? dockCalendar(scene, q) : undefined;
    if (scene && wide) {
      ScrollTrigger.create({
        trigger: '.stage',
        start: 'top top',
        endTrigger: '.calc',
        end: 'top top',
        onUpdate: (s) => scene.setProgress(s.progress),
        onRefresh: (s) => scene.setProgress(s.progress),
      });
    }

    // Farklı hızlarda kayan belgeler
    gsap.utils.toArray<HTMLElement>('.drift').forEach((el) => {
      const speed = Number(el.dataset.speed) * (wide ? 1 : 0.45);
      gsap.fromTo(
        el,
        { y: speed * 260, rotate: Number(el.dataset.from) },
        { y: speed * -260, rotate: Number(el.dataset.to), ease: 'none', scrollTrigger: { trigger: '.promise', start: 'top bottom', end: 'bottom top', scrub: 0.6 } },
      );
    });

    if (wide) {
      // Evrakın yolu: dikey kaydırma adımları yana taşır, görseller kendi hızında gelir
      const track = q('.route-track');
      const distance = () => track.scrollWidth - window.innerWidth;
      const travel = gsap.to(track, {
        x: () => -distance(),
        ease: 'none',
        scrollTrigger: { trigger: '.route-pin', start: 'top top', end: () => `+=${distance()}`, pin: true, scrub: 0.5, invalidateOnRefresh: true, anticipatePin: 1 },
      });
      gsap.to('.route-line span', { scaleX: 1, ease: 'none', scrollTrigger: { trigger: '.route-pin', start: 'top top', end: () => `+=${distance()}`, scrub: 0.5 } });
      gsap.utils.toArray<HTMLElement>('.route-art').forEach((art) => {
        gsap.fromTo(art, { x: 110 }, { x: -70, ease: 'none', scrollTrigger: { containerAnimation: travel, trigger: art, start: 'left right', end: 'right left', scrub: true } });
      });
      const stamp = q('.route .stamp');
      gsap.fromTo(
        stamp,
        { scale: 2.2, opacity: 0, rotate: 8 },
        { scale: 1, opacity: 1, rotate: -9, duration: 0.32, ease: 'power4.in', scrollTrigger: { containerAnimation: travel, trigger: stamp, start: 'left 62%', toggleActions: 'play none none reverse' } },
      );
    } else {
      const stamp = q('.route .stamp');
      gsap.fromTo(
        stamp,
        { scale: 2.2, opacity: 0, rotate: 8 },
        { scale: 1, opacity: 1, rotate: -9, duration: 0.32, ease: 'power4.in', scrollTrigger: { trigger: stamp, start: 'top 75%', toggleActions: 'play none none reverse' } },
      );
      gsap.utils.toArray<HTMLElement>('.route-art').forEach((art) => {
        gsap.fromTo(art, { y: 34 }, { y: -34, ease: 'none', scrollTrigger: { trigger: art, start: 'top bottom', end: 'bottom top', scrub: 0.4 } });
      });
    }
    return undock;
  });

  return {
    scene,
    stop: () => {
      mm.revert();
      scene?.dispose();
      root.classList.remove('has-3d', 'has-fx');
    },
  };
}
