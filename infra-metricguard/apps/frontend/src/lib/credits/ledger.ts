import type { Anonymizer } from '@/lib/demo-mode/anonymize';

export type LedgerType = 'purchase' | 'coupon' | 'reservation' | 'refund';

export interface LedgerRow {
  date: string;            // ISO
  type: LedgerType;
  delta: number;           // signed credits
  balance_after: number;   // running balance after this row applied
  reference: string;       // raw provider id (Stripe session / coupon code / resv id)
  context: string;         // human extra (e.g. repo/branch on reservation rows)
}

export interface LedgerPurchase {
  credits: number;
  amount_usd: number;
  stripe_checkout_session: string;
  created_at: string;
}

export interface LedgerCoupon {
  code: string;
  credits: number;
  redeemed_at: string;
}

export interface LedgerReservation {
  id: string;
  repo: string;
  branch: string;
  credits: number;
  created_at: string;
  expires_at: string;
  state: 'active' | 'consumed' | 'expired';
}

export interface LedgerInput {
  purchases: LedgerPurchase[];
  coupons: LedgerCoupon[];
  reservations: LedgerReservation[];
  balanceNow: number;
}

export function unifyLedger(input: LedgerInput): LedgerRow[] {
  const rows: Omit<LedgerRow, 'balance_after'>[] = [];
  for (const p of input.purchases) {
    rows.push({ date: p.created_at, type: 'purchase', delta: p.credits, reference: p.stripe_checkout_session, context: `$${p.amount_usd}` });
  }
  for (const c of input.coupons) {
    rows.push({ date: c.redeemed_at, type: 'coupon', delta: c.credits, reference: c.code, context: '' });
  }
  for (const r of input.reservations) {
    if (r.state === 'expired') {
      // refund row at expires_at
      rows.push({ date: r.expires_at, type: 'reservation', delta: r.credits, reference: r.id, context: `${r.repo}/${r.branch}` });
    } else if (r.state === 'consumed') {
      rows.push({ date: r.created_at, type: 'reservation', delta: -r.credits, reference: r.id, context: `${r.repo}/${r.branch}` });
    } else {
      // active — outstanding hold; show as negative pending
      rows.push({ date: r.created_at, type: 'reservation', delta: -r.credits, reference: r.id, context: `${r.repo}/${r.branch}` });
    }
  }
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  // Reverse scan to compute balance_after
  let running = input.balanceNow;
  const out: LedgerRow[] = [];
  for (const r of rows) {
    out.push({ ...r, balance_after: running });
    running -= r.delta;
  }
  return out;
}

export function applyDemoMode(rows: LedgerRow[], a: Anonymizer): LedgerRow[] {
  return rows.map((r) => {
    let context = r.context;
    if (r.type === 'reservation' && context.includes('/')) {
      const [repo, branch] = context.split('/');
      context = `${a.scrubRepo(repo)}/${a.scrubBranch(branch)}`;
    }
    return { ...r, reference: a.scrubLedgerReference(r.reference), context };
  });
}

export function toCsvLine(row: LedgerRow): string {
  const esc = (s: string) => (/[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [row.date, row.type, String(row.delta), String(row.balance_after), esc(row.reference), esc(row.context)].join(',');
}

export function toCsv(rows: LedgerRow[]): string {
  return ['date,type,delta,balance_after,reference,context', ...rows.map(toCsvLine)].join('\n');
}
