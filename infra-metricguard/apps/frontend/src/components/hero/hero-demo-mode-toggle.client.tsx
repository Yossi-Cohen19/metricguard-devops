"use client";

import { useOptimistic, useTransition } from "react";
import { Switch } from "@/components/ui/switch";

type Action = (next: boolean) => Promise<{ enabled: boolean }>;

export function HeroDemoModeToggle({
  initialEnabled,
  action,
}: {
  initialEnabled: boolean;
  action: Action;
}) {
  const [serverEnabled, setServerEnabled] = useOptimistic<boolean, boolean>(
    initialEnabled,
    (_prev, next) => next,
  );
  const [, startTransition] = useTransition();

  const handleChange = (next: boolean) => {
    startTransition(async () => {
      setServerEnabled(next);
      try {
        await action(next);
      } catch {
        // useOptimistic auto-reverts on rejection
      }
    });
  };

  return (
    <label className="inline-flex items-center gap-2 text-xs font-mono text-neutral-400">
      <Switch
        aria-label="Demo mode — anonymize repo names, paths, and identifiers"
        checked={serverEnabled}
        onCheckedChange={handleChange}
      />
      <span>DEMO MODE</span>
    </label>
  );
}
