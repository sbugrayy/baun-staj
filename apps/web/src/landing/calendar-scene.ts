import {
  AmbientLight,
  CanvasTexture,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { CalendarDay, InternshipCalendar } from './internship-calendar';

/**
 * Staj takvimi, üç boyutlu: iş günleri yükselen kâğıt bloklar, resmi tatiller alçak pembe, hafta sonları zemine gömülü.
 * Kaydırma ilerlemesi (0: karşıdan alçak bakış, 1: tepeden okunur takvim) kamerayı ve blokların yükselmesini sürer.
 * Yalnız bir şey değişirken çizer; ekranda değilken durur.
 */

const COLORS = { is: '#ffffff', tatil: '#ffb3c7', sayilmaz: '#2c49d1', disarida: '#2c49d1' } as const;
const INK = { is: '#1c35b4', tatil: '#8c1240', sayilmaz: '#8fa1ff', disarida: '#4d66e0' } as const;
const HEIGHT = { is: 0.62, tatil: 0.2, sayilmaz: 0.1, disarida: 0.06 } as const;
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - (1 - t) ** 4;

interface Tile {
  group: Group;
  box: Mesh;
  face: Mesh<PlaneGeometry, MeshBasicMaterial>;
  height: number;
  order: number;
}

function faceTexture(day: CalendarDay, first: boolean): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = INK[day.kind];
  g.textAlign = 'left';
  g.font = `750 74px "Archivo Variable", sans-serif`;
  const [, m, d] = day.date.split('-').map(Number) as [number, number, number];
  g.fillText(String(d), 14, 74);
  g.font = `600 25px "Archivo Variable", sans-serif`;
  if (day.kind === 'is') g.fillText(`${day.nth}. gün`, 16, 140);
  if (day.kind === 'tatil') g.fillText('tatil', 16, 140);
  if (d === 1 || first) {
    g.textAlign = 'right';
    g.fillText(MONTHS[m - 1]!, 146, 42);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export interface CalendarScene {
  setCalendar(c: InternshipCalendar): void;
  setProgress(p: number): void;
  dispose(): void;
}

export function createCalendarScene(host: HTMLElement): CalendarScene {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  host.append(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 80);
  scene.add(new AmbientLight('#cdd6ff', 1.7));
  const sun = new DirectionalLight('#ffffff', 2.4);
  sun.position.set(-5, 9, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
  sun.shadow.radius = 5;
  scene.add(sun);

  const floor = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: '#071048', opacity: 0.34 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const board = new Group();
  scene.add(board);
  const boxGeometry = new RoundedBoxGeometry(0.92, 1, 0.92, 3, 0.05);
  const faceGeometry = new PlaneGeometry(0.88, 0.88);
  const materials = {
    is: new MeshStandardMaterial({ color: COLORS.is, roughness: 0.85 }),
    tatil: new MeshStandardMaterial({ color: COLORS.tatil, roughness: 0.85 }),
    sayilmaz: new MeshStandardMaterial({ color: COLORS.sayilmaz, roughness: 0.9 }),
    disarida: new MeshStandardMaterial({ color: COLORS.disarida, roughness: 0.9, transparent: true, opacity: 0.45 }),
  };

  let tiles: Tile[] = [];
  let rows = 5;
  let target = 0;
  let progress = 0;
  let bornAt = performance.now();
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let visible = true;
  let raf = 0;

  const clearTiles = () => {
    for (const t of tiles) {
      board.remove(t.group);
      t.face.material.map?.dispose();
      t.face.material.dispose();
    }
    tiles = [];
  };

  const setCalendar = (c: InternshipCalendar) => {
    clearTiles();
    rows = c.days.length / 7;
    tiles = c.days.map((day, i) => {
      const group = new Group();
      group.position.set((i % 7) - 3, 0, Math.floor(i / 7) - (rows - 1) / 2);
      const box = new Mesh(boxGeometry, materials[day.kind]);
      box.castShadow = day.kind === 'is' || day.kind === 'tatil';
      box.receiveShadow = true;
      const face = new Mesh(faceGeometry, new MeshBasicMaterial({ map: faceTexture(day, i === 0), transparent: true, depthWrite: false }));
      face.rotation.x = -Math.PI / 2;
      group.add(box, face);
      board.add(group);
      return { group, box, face, height: HEIGHT[day.kind], order: day.nth ?? 0 };
    });
    bornAt = performance.now();
    wake();
  };

  const layout = (now: number) => {
    // Bloklar sırayla yükselir: 1. günden 20. güne
    const age = (now - bornAt) / 1000;
    for (const t of tiles) {
      const rise = easeOut(clamp01((age - t.order * 0.035) / 0.7));
      const h = Math.max(0.03, t.height * rise);
      t.box.scale.y = h;
      t.box.position.y = h / 2;
      t.face.position.y = h + 0.004;
    }

    const w = host.clientWidth;
    const h = host.clientHeight;
    const wide = w >= 900;
    const p = progress * progress * (3 - 2 * progress);
    // Takvimin ekranda kaplayacağı genişlik (px) ve merkezinin ekrandaki yeri
    const widthPx = wide ? lerp(w * 0.62, Math.min(w * 0.46, h * 0.92), p) : lerp(w * 1.35, w * 0.86, p);
    const cx = wide ? lerp(0.36, 0.31, p) : 0.5;
    const cy = wide ? lerp(0.86, 0.52, p) : lerp(0.96, 0.33, p);
    const tilt = lerp(0.42, 1.32, p); // yatayla açı (radyan)
    const turn = lerp(-0.5, 0, p) + pointer.x * 0.05;
    const visibleWidth = (7.2 * w) / widthPx;
    const dist = visibleWidth / 2 / (Math.tan(((camera.fov / 2) * Math.PI) / 180) * camera.aspect);
    const a = tilt + pointer.y * 0.03;
    camera.position.set(Math.sin(turn) * Math.cos(a) * dist, Math.sin(a) * dist, Math.cos(turn) * Math.cos(a) * dist);
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(w, h, (0.5 - cx) * w, (0.5 - cy) * h, w, h);
    return age < 0.7 + 21 * 0.035;
  };

  const tick = (now: number) => {
    raf = 0;
    if (!visible) return;
    progress += (target - progress) * 0.14;
    pointer.x += (pointer.tx - pointer.x) * 0.07;
    pointer.y += (pointer.ty - pointer.y) * 0.07;
    const rising = layout(now);
    renderer.render(scene, camera);
    const moving = Math.abs(target - progress) + Math.abs(pointer.tx - pointer.x) + Math.abs(pointer.ty - pointer.y) > 0.002;
    if (rising || moving) wake();
  };
  function wake() {
    if (!raf && visible) raf = requestAnimationFrame(tick);
  }

  const resize = () => {
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    camera.aspect = host.clientWidth / Math.max(1, host.clientHeight);
    camera.updateProjectionMatrix();
    wake();
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    wake();
  };
  const sizes = new ResizeObserver(resize);
  sizes.observe(host);
  const sight = new IntersectionObserver(([e]) => {
    visible = e!.isIntersecting;
    wake();
  });
  sight.observe(host);
  window.addEventListener('pointermove', onPointer, { passive: true });
  resize();

  return {
    setCalendar,
    setProgress(p) {
      target = clamp01(p);
      wake();
    },
    dispose() {
      cancelAnimationFrame(raf);
      raf = 0;
      visible = false;
      sizes.disconnect();
      sight.disconnect();
      window.removeEventListener('pointermove', onPointer);
      clearTiles();
      boxGeometry.dispose();
      faceGeometry.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      Object.values(materials).forEach((m) => m.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
