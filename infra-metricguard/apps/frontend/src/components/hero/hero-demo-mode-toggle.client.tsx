'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Switch } from '@/components/ui/switch';
import { setDemoMode } from '@/lib/demo-mode/actions';

interface Props {
  initialEnabled: boolean;
}

// Plan 4 Phase 3 Inc 6 Task 6.14 (GAP 14) — Demo Mode toggle in the dashboard
// header. Single point of "anonymize mid-demo" control. Source-of-truth is
// the existing `mg-demo-mode` cookie via the existing `setDemoMode` server
// action — the panel under /settings shares the same cookie, so flipping it
// here flips it there.
//
// Spec §5.7 places the toggle in the top-right area of every dashboard
// route; the V-or-E audit (Inc 13 Task 13.7) may relocate it into the user
// menu later, but the SHIPPING surface is the header next to the theme
// toggle.
export function HeroDemoModeToggle({ initialEnabled }: Props) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [isPending, startTransition] = useTransition();

  function handleToggle(next: boolean) {
    const prev = enabled;
    setEnabled(next);
    startTransition(async () => {
      try {
        await setDemoMode(next);
        router.refresh();
      } catch {
        // Revert optimistic toggle on failure; the dashboard shell stays
        // mounted so the user sees the switch snap back without a reload.
        setEnabled(prev);
      }
    });
  }

  return (
    <div
      data-testid="demo-mode-header-toggle"
      className="flex items-center gap-2"
    >
      <span className="hidden text-xs uppercase tracking-wider text-muted-foreground sm:inline">
        Demo
      </span>
      <Switch
        checked={enabled}
        disabled={isPending}
        onCheckedChange={handleToggle}
        aria-label="Demo Mode"
      />
    </div>
  );
}
