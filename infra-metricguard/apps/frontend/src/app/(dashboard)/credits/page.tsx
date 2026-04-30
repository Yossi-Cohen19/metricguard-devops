"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

const BUNDLES = [
  { size: 1,  price: 25,  label: "1 credit",   perScan: "$25.00" },
  { size: 5,  price: 100, label: "5 credits",  perScan: "$20.00" },
  { size: 10, price: 200, label: "10 credits", perScan: "$20.00" },
  { size: 25, price: 400, label: "25 credits", perScan: "$16.00", popular: true },
  { size: 50, price: 800, label: "50 credits", perScan: "$16.00" },
] as const;

export default function CreditsPage() {
  const [balance, setBalance] = useState<{ available: number; reserved: number } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch("/api/credits/balance")
      .then((r) => r.json())
      .then((d) => setBalance({ available: d.available ?? 0, reserved: d.reserved ?? 0 }))
      .catch(() => setBalance({ available: 0, reserved: 0 }));
  }, []);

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

      {/* Bundles */}
      <div>
        <h2 className="text-xl font-semibold mb-4">Buy Credits</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {BUNDLES.map((b) => (
            <Card key={b.size} className={"popular" in b && b.popular ? "border-primary" : ""}>
              <CardContent className="pt-6 space-y-3">
                <div className="flex items-start justify-between">
                  <p className="text-lg font-semibold">{b.label}</p>
                  {"popular" in b && b.popular && <Badge>Most popular</Badge>}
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
