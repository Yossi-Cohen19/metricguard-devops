"use client";

import { useState } from 'react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { AutoRefillState } from '@/lib/credits/fixtures';

export interface AutoRefillToggleProps {
  initial: AutoRefillState;
  hasPriorPurchase: boolean;
}

export function AutoRefillToggle({ initial, hasPriorPurchase }: AutoRefillToggleProps) {
  const [state, setState] = useState(initial);
  const [threshold, setThreshold] = useState(initial.threshold_credits);
  const [saving, setSaving] = useState(false);
  if (!hasPriorPurchase) {
    return (
      <Card data-testid="auto-refill-teaser" className="opacity-70">
        <CardHeader className="pb-3">
          <CardTitle className="text-base text-muted-foreground">Auto-refill</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Auto-refill available after your first purchase — prevents CI from failing when your balance hits zero.
          </p>
        </CardContent>
      </Card>
    );
  }

  async function patch(patchBody: Partial<AutoRefillState>) {
    setSaving(true);
    try {
      const res = await fetch('/api/credits/auto-refill', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchBody),
      });

      // Audit batch rank=5 — the prior code skipped past res.ok and tried
      // to setState with whatever JSON the error page returned, so a 404
      // (route not deployed) or 502 (backend down) silently set state to
      // {error: "..."} and showed a misleading "Auto-refill enabled"
      // toast. Guard the response status before consuming it.
      if (!res.ok) {
        let message = 'Auto-refill is unavailable right now — try again.';
        try {
          const errBody = (await res.json()) as { error?: string; message?: string };
          if (errBody?.message) message = errBody.message;
          else if (errBody?.error) message = errBody.error;
        } catch {
          // Non-JSON error body — fall through to the default message.
        }
        toast.error(message);
        return;
      }

      const data: AutoRefillState = await res.json();
      setState(data);
      setThreshold(data.threshold_credits);
      toast.success(data.enabled ? 'Auto-refill enabled' : 'Auto-refill disabled');
    } catch {
      toast.error('Could not update auto-refill — try again');
    } finally { setSaving(false); }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Auto-refill</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-4">
          <div>
            <label htmlFor="auto-refill-switch" className="text-sm font-medium">
              Auto-buy the 25-pack when balance drops below {threshold} credits
            </label>
            {state.enabled && state.payment_method_last4 && (
              <p className="text-xs text-muted-foreground mt-1">
                Next auto-refill will charge <span className="font-mono">••••{state.payment_method_last4}</span>
              </p>
            )}
          </div>
          <Switch
            id="auto-refill-switch"
            checked={state.enabled}
            disabled={saving}
            onCheckedChange={(checked: boolean) => patch({ enabled: checked, threshold_credits: threshold })}
          />
        </div>
        {state.enabled && (
          <div className="mt-3 flex items-center gap-2">
            <label htmlFor="auto-refill-threshold" className="text-xs text-muted-foreground">Threshold</label>
            <input
              id="auto-refill-threshold"
              type="number"
              min={1}
              max={50}
              value={threshold}
              onChange={(e) => setThreshold(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
              onBlur={() => patch({ enabled: true, threshold_credits: threshold })}
              className="w-20 rounded-md border border-border bg-background px-2 py-1 text-sm tabular-nums"
            />
            <span className="text-xs text-muted-foreground">credits</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
