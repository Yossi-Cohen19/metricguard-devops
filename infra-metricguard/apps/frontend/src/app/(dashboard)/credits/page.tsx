"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Gift, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

const BUNDLES = [
  { size: 1,  price: 25,  label: "1 credit",   perScan: "$25.00", discount: null },
  { size: 5,  price: 100, label: "5 credits",  perScan: "$20.00", discount: "Save 20%" },
  { size: 10, price: 200, label: "10 credits", perScan: "$20.00", discount: "Save 20%" },
  { size: 25, price: 400, label: "25 credits", perScan: "$16.00", discount: "Save 36%" },
  { size: 50, price: 800, label: "50 credits", perScan: "$16.00", discount: "Save 36%" },
] as const;

export default function CreditsPage() {
  const [balance, setBalance] = useState<{ available: number; reserved: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [redeeming, setRedeeming] = useState(false);

  useEffect(() => {
    fetch("/api/credits/balance")
      .then((r) => r.json())
      .then((d) => setBalance({ available: d.available ?? 0, reserved: d.reserved ?? 0 }))
      .catch(() => setBalance({ available: 0, reserved: 0 }));
  }, []);

  // Coupon redemption — POSTs to the API which validates, deducts a slot,
  // and returns the new wallet balance. The button stays disabled until the
  // user has typed something.
  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = coupon.trim();
    if (!code) return;

    setRedeeming(true);
    try {
      const resp = await fetch("/api/proxy/coupons/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data: {
        error?: string;
        message?: string;
        credits_granted?: number;
        balance?: number;
      } = await resp.json().catch(() => ({}));

      if (resp.ok && data.credits_granted) {
        toast.success(`+${data.credits_granted} credits added 🎉`, {
          description: data.message || "Enjoy your scans on us!",
        });
        setBalance((b) => ({
          available: data.balance ?? (b?.available ?? 0) + data.credits_granted!,
          reserved: b?.reserved ?? 0,
        }));
        setCoupon("");
        return;
      }

      // Specific error messages — match the API response codes.
      switch (data.error) {
        case "coupon_not_found":
          toast.error("Invalid coupon code", { description: "Double-check the spelling and try again." });
          break;
        case "coupon_expired":
        case "coupon_inactive":
          toast.error("This coupon has expired", { description: data.message });
          break;
        case "already_redeemed":
          toast.error("You've already used this coupon", { description: "One redemption per organisation." });
          break;
        case "coupon_limit_reached":
          toast.error("Coupon fully redeemed", { description: "All available redemptions have been claimed." });
          break;
        default:
          toast.error("Couldn't redeem coupon", { description: data.message || `HTTP ${resp.status}` });
      }
    } catch {
      toast.error("Couldn't reach MetricGuard", { description: "Try again in a moment." });
    } finally {
      setRedeeming(false);
    }
  };

  const handlePurchase = async (bundle: number) => {
    setLoading(true);
    try {
      const resp = await fetch("/api/credits/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bundle }),
      });
      const data = await resp.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        toast.error((data as { error?: string }).error ?? "Purchase failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-8 px-4 space-y-8">
      {/* Balance */}
      <Card>
        <CardHeader>
          <CardTitle>Credit Balance</CardTitle>
        </CardHeader>
        <CardContent>
          {balance === null ? (
            <div className="flex gap-8 animate-pulse">
              <div>
                <div className="h-10 w-16 rounded bg-muted mb-2" />
                <div className="h-3 w-16 rounded bg-muted" />
              </div>
            </div>
          ) : (
            <div className="flex gap-8">
              <div>
                <p className="text-4xl font-bold tabular-nums">{balance.available}</p>
                <p className="text-sm text-muted-foreground">available</p>
              </div>
              {balance.reserved > 0 && (
                <div>
                  <p className="text-4xl font-bold text-muted-foreground tabular-nums">{balance.reserved}</p>
                  <p className="text-sm text-muted-foreground">reserved (in-flight scans)</p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Coupon redeem */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Gift aria-hidden="true" className="h-4 w-4 text-primary" />
            Have a coupon?
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRedeem} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="Enter your coupon code"
              value={coupon}
              onChange={(e) => setCoupon(e.target.value.toUpperCase())}
              disabled={redeeming}
              className="flex-1 rounded-lg border border-border bg-background px-4 py-2 text-sm font-mono uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <Button type="submit" disabled={redeeming || !coupon.trim()}>
              {redeeming ? (
                <>
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  Redeeming…
                </>
              ) : (
                "Redeem"
              )}
            </Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">
            One redemption per organisation. Codes are added to your credit balance instantly.
          </p>
        </CardContent>
      </Card>

      {/* Bundles */}
      <div>
        <h2 className="text-xl font-semibold mb-4">Buy Credits</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {BUNDLES.map((b) => (
            <Card key={b.size}>
              <CardContent className="pt-6 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-lg font-semibold">{b.label}</p>
                  {b.discount && (
                    <Badge variant="success" className="shrink-0">{b.discount}</Badge>
                  )}
                </div>
                <p className="text-3xl font-bold">${b.price}</p>
                <p className="text-sm text-muted-foreground">{b.perScan} per scan</p>
                <Button
                  className="w-full"
                  onClick={() => handlePurchase(b.size)}
                  disabled={loading}
                >
                  Buy
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Info */}
      <p className="text-sm text-muted-foreground">
        Credits never expire. 1 credit = 1 full scan with all MetricGuard engines.
        Need CI/CD integration?{" "}
        <a href="/settings" className="underline">Upgrade to Enterprise</a>.
      </p>
    </div>
  );
}
