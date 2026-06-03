// rank=82: pure JSX with no hooks — drop 'use client' so the RSC build
// keeps this on the server boundary.

import { DollarSign, TrendingDown, TrendingUp } from "lucide-react";

interface Props {
  totalCost: number;
  potentialSavings: number;
  resolvedSavings: number;
}

function formatCurrency(val: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(val);
}

export function SavingsCard({ totalCost, potentialSavings, resolvedSavings }: Props) {
  return (
    <div className="rounded-xl border border-border bg-gradient-to-br from-brand-950 to-brand-900 p-6">
      <div className="flex items-center gap-2 text-brand-300">
        <DollarSign className="h-5 w-5" />
        <h3 className="text-sm font-medium">FinOps Impact Calculator</h3>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4">
        <div>
          <p className="text-xs text-brand-400">Estimated Monthly Waste</p>
          <p className="mt-1 text-2xl font-bold text-severity-critical tabular-nums">{formatCurrency(totalCost)}</p>
          <div className="mt-1 flex items-center gap-1 text-xs text-severity-critical">
            <TrendingUp aria-hidden="true" className="h-3 w-3" />
            <span>from open findings</span>
          </div>
        </div>

        <div>
          <p className="text-xs text-brand-400">Potential Savings</p>
          <p className="mt-1 text-2xl font-bold text-severity-medium tabular-nums">{formatCurrency(potentialSavings)}</p>
          <div className="mt-1 flex items-center gap-1 text-xs text-severity-medium">
            <TrendingDown aria-hidden="true" className="h-3 w-3" />
            <span>if all resolved</span>
          </div>
        </div>

        <div>
          <p className="text-xs text-brand-400">Already Saved</p>
          <p className="mt-1 text-2xl font-bold text-severity-resolved tabular-nums">{formatCurrency(resolvedSavings)}</p>
          <div className="mt-1 flex items-center gap-1 text-xs text-severity-resolved">
            <TrendingDown aria-hidden="true" className="h-3 w-3" />
            <span>from resolved issues</span>
          </div>
        </div>
      </div>
    </div>
  );
}
