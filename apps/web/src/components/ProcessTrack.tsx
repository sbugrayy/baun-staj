import type { ApplicationStatus } from '@baun-staj/shared';
import { Check, X } from 'lucide-react';

const STEPS = ['Başvuru', 'Ön kontrol', 'Komisyon', 'Staj bürosu', 'Staj ve defter'];

/** Başvurunun süreçte nerede olduğu. stop: bu adımda kaldı (geri çevrildi, reddedildi, geri çekildi). */
function position(status: ApplicationStatus, sent: boolean): { at: number; stop: boolean } {
  switch (status) {
    case 'on_kontrolde':
      return { at: 1, stop: false };
    case 'on_kontrol_hatasi':
    case 'ai_geri_cevirdi':
      return { at: 1, stop: true };
    case 'komisyon_bekliyor':
      return { at: 2, stop: false };
    case 'duzeltme_istendi':
    case 'komisyon_reddetti':
      return { at: 2, stop: true };
    case 'komisyon_onayladi':
      return { at: sent ? 4 : 3, stop: false };
    default:
      return { at: 0, stop: status !== 'taslak' };
  }
}

export function ProcessTrack({ status, sent }: { status: ApplicationStatus; sent: boolean }) {
  const { at, stop } = position(status, sent);
  return (
    <ol className="process" aria-label="Başvurunun aşaması">
      {STEPS.map((label, i) => (
        <li key={label} className={i < at ? 'done' : i === at ? (stop ? 'now stop' : 'now') : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="process-dot">{i < at ? <Check aria-hidden /> : i === at && stop ? <X aria-hidden /> : null}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}
