import { Gift } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export interface CouponRow {
  code: string;
  credits_per_use: number;
  redeemed: number;
  credits_granted: number;
  active: boolean;
  expired: boolean;
  expires_at: string;
}

export interface CouponTableProps {
  rows: CouponRow[];
  totalRedemptions: number;
  totalCreditsGranted: number;
}

const VISIBLE_THRESHOLD = 4;

/**
 * CouponTable — extracted from /admin page so we can add a scroll
 * affordance + bottom fade overlay + "Scroll for N more" chip when
 * row count exceeds 4. First row always renders above the fold.
 */
export function CouponTable({
  rows,
  totalRedemptions,
  totalCreditsGranted,
}: CouponTableProps) {
  const overflowCount = Math.max(rows.length - VISIBLE_THRESHOLD, 0);
  const hasOverflow = overflowCount > 0;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Gift aria-hidden="true" className="h-4 w-4 text-primary" />
          Coupon Redemptions
        </CardTitle>
        <span className="text-xs text-muted-foreground">
          {totalRedemptions} total &middot; {totalCreditsGranted} credits granted
        </span>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            No coupons defined yet.
          </p>
        ) : (
          <div className="relative">
            <div
              data-testid="coupon-table-body"
              className={
                hasOverflow ? 'overflow-y-auto max-h-64' : 'overflow-x-auto'
              }
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="text-left font-medium pb-2">Code</th>
                    <th className="text-right font-medium pb-2">Credits / use</th>
                    <th className="text-right font-medium pb-2">Redeemed</th>
                    <th className="text-right font-medium pb-2">Granted</th>
                    <th className="text-left font-medium pb-2 pl-4">Status</th>
                    <th className="text-left font-medium pb-2 pl-4">Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.code} className="border-b border-border/50">
                      <td className="py-3 font-mono text-xs">{c.code}</td>
                      <td className="py-3 text-right tabular-nums">
                        {c.credits_per_use}
                      </td>
                      <td className="py-3 text-right tabular-nums font-semibold">
                        {c.redeemed}
                      </td>
                      <td className="py-3 text-right tabular-nums">
                        {c.credits_granted}
                      </td>
                      <td className="py-3 pl-4">
                        {c.expired ? (
                          <Badge
                            variant="outline"
                            className="border-muted-foreground/30 text-muted-foreground"
                          >
                            Expired
                          </Badge>
                        ) : c.active ? (
                          <Badge variant="success">Active</Badge>
                        ) : (
                          <Badge variant="outline">Disabled</Badge>
                        )}
                      </td>
                      <td className="py-3 pl-4 text-xs text-muted-foreground">
                        {new Date(c.expires_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hasOverflow && (
              <>
                <div
                  data-testid="coupon-table-fade"
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-background to-transparent"
                />
                <span
                  data-testid="coupon-table-overflow-chip"
                  className="absolute bottom-1 right-2 inline-flex items-center rounded-full bg-muted/70 px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                >
                  Scroll for {overflowCount} more
                </span>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
