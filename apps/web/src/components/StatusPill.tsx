import { type ApplicationStatus, STATUS_LABELS } from '@baun-staj/shared';

export function StatusPill({ status }: { status: ApplicationStatus }) {
  return <span className={`pill pill-${status}`}>{STATUS_LABELS[status]}</span>;
}
