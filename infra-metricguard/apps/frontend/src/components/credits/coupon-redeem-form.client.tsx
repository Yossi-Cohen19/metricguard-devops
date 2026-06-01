"use client";

import { useEffect, useRef, useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { CouponValidation } from '@/lib/credits/fixtures';

const DEBOUNCE_MS = 350;

export interface CouponRedeemFormProps {
  currentBalance: number;
  onSuccess: (creditsGranted: number, newBalance: number) => void;
}

export function CouponRedeemForm({ currentBalance, onSuccess }: CouponRedeemFormProps) {
  const [code, setCode] = useState('');
  const [validation, setValidation] = useState<CouponValidation | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!code.trim()) { setValidation(null); return; }
    debounceRef.current = setTimeout(async () => {
      try {
        const r = await fetch('/api/proxy/coupons/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: code.trim() }),
        });
        setValidation(await r.json());
      } catch {
        setValidation({ valid: false, reason: 'coupon_not_found' });
      }
    }, DEBOUNCE_MS);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [code]);

  async function redeem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setRedeeming(true);
    try {
      const r = await fetch('/api/proxy/coupons/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await r.json();
      if (r.ok && data.credits_granted) {
        onSuccess(data.credits_granted, data.balance ?? currentBalance + data.credits_granted);
        setCode('');
        setValidation(null);
      } else {
        const messages: Record<string, string> = {
          coupon_not_found: 'Invalid coupon code',
          coupon_expired: 'This coupon has expired',
          coupon_inactive: 'This coupon is inactive',
          already_redeemed: "You've already used this coupon",
          coupon_limit_reached: 'This coupon is fully redeemed',
        };
        setError(messages[data.error] ?? data.message ?? 'Could not redeem coupon');
      }
    } catch {
      setError("Couldn't reach MetricGuard — try again in a moment");
    } finally { setRedeeming(false); }
  }

  const previewValid = validation && validation.valid;
  const previewError = validation && !validation.valid ? validation : null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Gift aria-hidden="true" className="h-4 w-4 text-primary" />
          Have a coupon?
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={redeem} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="Enter your coupon code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            disabled={redeeming}
            className="flex-1 rounded-lg border border-border bg-background px-4 py-2 text-sm font-mono uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <Button type="submit" disabled={redeeming || !code.trim() || (validation !== null && !validation.valid)}>
            {redeeming ? (<><Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />Redeeming…</>) :
              previewValid ? `Redeem +${(validation as { valid: true; credits: number }).credits} credits` : 'Redeem'}
          </Button>
        </form>
        {previewValid && (
          <p data-testid="coupon-preview-chip" className="mt-2 inline-flex items-center gap-2 text-xs text-mg-ok">
            +{(validation as { valid: true; credits: number }).credits} credits
            <span className="text-muted-foreground">·</span>
            expires {new Date((validation as { valid: true; expires_at: string }).expires_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' })}
            <span className="text-muted-foreground">·</span>
            {(validation as { valid: true; redemptions_left: number }).redemptions_left} redemptions left
          </p>
        )}
        {previewError && (
          <p className="mt-2 text-xs text-mg-danger">
            {previewError.reason === 'coupon_not_found' ? 'No coupon matches this code.' :
             previewError.reason === 'coupon_expired'   ? 'This coupon has expired.' :
             previewError.reason === 'already_redeemed' ? "You've already redeemed this coupon." :
             'This coupon is fully redeemed.'}
          </p>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-mg-danger">{error}</p>}
      </CardContent>
    </Card>
  );
}
