"use client";

import { CreditCard, ExternalLink } from "lucide-react";

interface Props {
  isAdmin: boolean;
}

export function BillingSection({ isAdmin }: Props) {
  const handleUpgrade = async () => {
    // In production, calls POST /api/v1/billing/checkout via server action
    // and redirects to the Stripe Checkout URL
    alert("Stripe Checkout would open here (configure STRIPE_SECRET_KEY to enable)");
  };

  const handlePortal = async () => {
    alert("Stripe Customer Portal would open here");
  };

  return (
    <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-6">
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5 text-brand-500" />
        <h2 className="text-lg font-semibold">Billing</h2>
      </div>
      <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
        Manage your MetricGuard subscription and payment method.
      </p>

      <div className="mt-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">Current Plan</p>
            <p className="text-2xl font-bold text-brand-500">Free</p>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              10 scans/month &middot; Basic SARIF reports
            </p>
          </div>
          <div className="text-right">
            <p className="text-sm text-[hsl(var(--muted-foreground))]">PRO Plan</p>
            <p className="text-xl font-bold">$999<span className="text-sm font-normal text-[hsl(var(--muted-foreground))]">/mo</span></p>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Unlimited scans &middot; DFA engines &middot; Economic Impact
            </p>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="mt-4 flex gap-3">
          <button
            onClick={handleUpgrade}
            className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
          >
            Upgrade to PRO
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handlePortal}
            className="flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] px-4 py-2 text-sm font-medium text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))]"
          >
            Manage Billing
          </button>
        </div>
      )}

      {!isAdmin && (
        <p className="mt-4 text-xs text-[hsl(var(--muted-foreground))]">
          Contact your organization admin to manage billing.
        </p>
      )}
    </div>
  );
}
