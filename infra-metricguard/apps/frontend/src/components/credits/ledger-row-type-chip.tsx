import type { LedgerType } from '@/lib/credits/ledger';

const MAP: Record<LedgerType, { label: string; cls: string }> = {
  purchase:    { label: 'Purchase',    cls: 'bg-mg-info/15 text-mg-info' },
  coupon:      { label: 'Coupon',      cls: 'bg-mg-ok/15 text-mg-ok' },
  reservation: { label: 'Reservation', cls: 'bg-mg-warn/15 text-mg-warn' },
  refund:      { label: 'Refund',      cls: 'bg-mg-ok/15 text-mg-ok' },
};

export function LedgerRowTypeChip({ type }: { type: LedgerType }) {
  const m = MAP[type];
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${m.cls}`}>{m.label}</span>;
}
