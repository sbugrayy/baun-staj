// Magic UI — Marquee (https://magicui.design, MIT, © Magic UI). Tailwind sınıfları düz CSS'e çevrildi.
import type { ReactNode } from 'react';
import './Marquee.css';

export function Marquee({ children, repeat = 3 }: { children: ReactNode; repeat?: number }) {
  return (
    <div className="marquee">
      {Array.from({ length: repeat }, (_, i) => (
        <div key={i} className="marquee-track" aria-hidden={i > 0 || undefined}>
          {children}
        </div>
      ))}
    </div>
  );
}
