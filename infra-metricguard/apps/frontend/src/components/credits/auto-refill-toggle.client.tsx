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
  if (!hasPriorPurchase) return null;

  async function patch(patchBody: Partial<AutoRefillState>) {
    setSaving(true);
    try {
      const res = await fetch('/api/credits/auto-refill', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchBody),
      });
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
