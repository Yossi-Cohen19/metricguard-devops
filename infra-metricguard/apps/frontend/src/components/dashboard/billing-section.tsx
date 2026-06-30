"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { CreditCard, ExternalLink, Loader2, CheckCircle2, Coins } from "lucide-react";
import { toast } from "sonner";
import { ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";
import { isEnterpriseTier, isCreditsTier, tierLabel } from "@/lib/license/tier";

interface Props {
  isAdmin: boolean;
  tier: string;
  stripeCustomerId: string | null;
  purchasedAt?: string | null;
  expiresAt?: string | null;
  paymentStatus?: string | null;
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function BillingSection({
  isAdmin,
  tier: initialTier,
  stripeCustomerId: initialCustomerId,
  purchasedAt,
  expiresAt,
  paymentStatus,
}: Props) {
  const [upgrading, setUpgrading] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [tier, setTier] = useState(initialTier);
  const [stripeCustomerId, setStripeCustomerId] = useState(initialCustomerId);
  const [confirmingUpgrade, setConfirmingUpgrade] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const searchParams = useSearchParams();
  const router = useRouter();

  const isEnterprise = isEnterpriseTier(tier);
  const isCredits = isCreditsTier(tier);

  // Post-checkout JWT staleness: when Stripe redirects back with ?billing=success,
  // the webhook may not have fired yet. Poll Clerk metadata until tier reads "pro".
  useEffect(() => {
    const billingStatus = searchParams.get("billing");
    if (billingStatus !== "success" || isEnterprise) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setConfirmingUpgrade(true);

    // Race the inter-attempt sleep against the abort signal so a fast
    // navigation away cancels the next fetch instead of letting the
    // setTimeout fire and surface a stale setState on an unmounted tree.
    const sleepWithAbort = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        const t = setTimeout(resolve, ms);
        controller.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });

    (async () => {
      for (let attempt = 0; attempt < 10; attempt++) {
        if (controller.signal.aborted) return;
        await sleepWithAbort(2000 * (attempt < 3 ? 1 : 2));
        if (controller.signal.aborted) return;

        try {
          const res = await fetch("/api/proxy/billing/tier-check", {
            signal: controller.signal,
          });
          if (res.ok) {
            const data = await res.json();
            if (data.tier === "pro" || data.tier === "enterprise") {
              setTier(data.tier);
              setStripeCustomerId(data.stripe_customer_id);
              setConfirmingUpgrade(false);
              toast.success("Welcome to MetricGuard Enterprise!");
              // router.refresh() picks up the rotated JWT + new
              // server-side license-key state on the next RSC render so
              // a "Manage Billing" click immediately after the toast
              // does not fire against a stale Clerk session.
              router.replace("/settings", { scroll: false });
              router.refresh();
              return;
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
        }
      }

      // After all retries, stop polling and show current state
      setConfirmingUpgrade(false);
      toast.info("Upgrade is processing. Please refresh the page in a moment.");
      router.replace("/settings", { scroll: false });
    })();

    return () => {
      controller.abort();
    };
  }, [searchParams, isEnterprise, router]);

  // Show confirming state while polling for webhook completion
  if (confirmingUpgrade) {
    return (
      <div className="rounded-xl border border-border/80 bg-card/70 p-6 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
        <div className="flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-brand-500" />
          <h2 className="text-lg font-semibold">Billing</h2>
        </div>
        <div className="mt-4 flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-4">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <div>
            <p className="text-sm font-medium text-foreground">
              Confirming your upgrade...
            </p>
            <p className="text-xs text-muted-foreground">
              Payment received. Activating your Enterprise subscription now.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleUpgrade = async () => {
    setUpgrading(true);
    try {
      const res = await fetch("/api/proxy/billing/checkout", { method: "POST" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        toast.error(err.error || `Failed to start checkout (HTTP ${res.status})`);
        return;
      }
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        toast.error("No checkout URL returned");
      }
    } catch {
      toast.error("Failed to connect to billing service");
    } finally {
      setUpgrading(false);
    }
  };

  const handlePortal = async () => {
    if (!stripeCustomerId) {
      toast.error("No billing account found. Upgrade to Enterprise first.");
      return;
    }
    setPortalLoading(true);
    try {
      const res = await fetch("/api/proxy/billing/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer_id: stripeCustomerId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        toast.error(err.error || `Failed to open portal (HTTP ${res.status})`);
        return;
      }
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        toast.error("No portal URL returned");
      }
    } catch {
      toast.error("Failed to connect to billing service");
    } finally {
      setPortalLoading(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border/80 bg-card/70 p-6 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
      <div className="flex items-center gap-2">
        <CreditCard className="h-5 w-5 text-brand-500" />
        <h2 className="text-lg font-semibold">Billing</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Manage your MetricGuard subscription and payment method.
      </p>

      <div className="mt-4 rounded-lg border border-border/80 bg-background/50 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground uppercase tracking-wider font-medium mb-1">Current Plan</p>
            <div className="flex items-center gap-2">
              <p className="text-2xl font-bold text-primary">
                {tierLabel(tier)}
              </p>
              {isEnterprise && (
                <CheckCircle2 aria-hidden="true" className="h-5 w-5 text-severity-resolved" />
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {isEnterprise
                ? "Unlimited scans \u00B7 All SSA engines \u00B7 CI/CD features \u00B7 Credits wallet available"
                : isCredits
                ? "1 credit = 1 full scan \u00B7 All engines included \u00B7 Credits never expire"
                : "No active plan \u00B7 Upload scans requires credits or Enterprise"}
            </p>
            {(purchasedAt || expiresAt || (paymentStatus && paymentStatus !== "active")) && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {purchasedAt && formatDate(purchasedAt) && (
                  <span>
                    <span className="text-muted-foreground/70">{isEnterprise ? "Subscribed" : "Member since"}:</span>{" "}
                    <span className="text-foreground/80 tabular-nums">{formatDate(purchasedAt)}</span>
                  </span>
                )}
                {expiresAt && formatDate(expiresAt) && (
                  <span>
                    <span className="text-muted-foreground/70">{isEnterprise ? "Renews" : "License valid through"}:</span>{" "}
                    <span className="text-foreground/80 tabular-nums">{formatDate(expiresAt)}</span>
                  </span>
                )}
                {paymentStatus && paymentStatus !== "active" && (
                  <span className="text-destructive font-medium">
                    Payment: {paymentStatus.replace(/_/g, " ")}
                  </span>
                )}
              </div>
            )}
          </div>
          {isEnterprise && (
            <div className="text-right">
              <p className="text-2xl font-bold tabular-nums">${ENTERPRISE_MONTHLY_USD}<span className="text-sm font-normal text-muted-foreground">/mo</span></p>
            </div>
          )}
          {(isCredits || isEnterprise) && (
            <Link
              href="/credits"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              {isEnterprise ? "Buy credits \u2192" : "View balance \u2192"}
            </Link>
          )}
        </div>
      </div>

      {/* Upgrade to Enterprise CTA (for credits or free tier) */}
      {!isEnterprise && isAdmin && (
        <div className="mt-4 rounded-lg border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">{`Enterprise \u2014 $${ENTERPRISE_MONTHLY_USD}`}<span className="text-xs font-normal text-muted-foreground">/mo</span></p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Unlimited scans &middot; GitHub Action &middot; Jira/Slack alerts &middot; 30-day offline JWT &middot; Priority support
              </p>
            </div>
            <button
              onClick={handleUpgrade}
              disabled={upgrading}
              className="shrink-0 flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
            >
              {upgrading ? (
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
              )}
              {upgrading ? "Redirecting\u2026" : "Upgrade to Enterprise"}
            </button>
          </div>
        </div>
      )}

      {isEnterprise && isAdmin && stripeCustomerId && (
        <div className="mt-4">
          <button
            onClick={handlePortal}
            disabled={portalLoading}
            className="flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50 cursor-pointer"
          >
            {portalLoading ? (
              <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CreditCard aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            {portalLoading ? "Opening portal\u2026" : "Manage Billing"}
          </button>
        </div>
      )}

      {!isAdmin && (
        <p className="mt-4 text-xs text-muted-foreground">
          Contact your organization admin to manage billing.
        </p>
      )}
    </div>
  );
}
