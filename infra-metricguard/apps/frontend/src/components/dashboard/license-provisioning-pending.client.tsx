"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const RETRY_DELAYS_MS = [1200, 2500, 5000, 8000] as const;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timeout);
        reject(signal.reason ?? new DOMException("aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

export function LicenseProvisioningPending() {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    (async () => {
      for (let i = 0; i < RETRY_DELAYS_MS.length; i += 1) {
        if (controller.signal.aborted) return;
        setAttempt(i + 1);
        try {
          await fetch("/api/proxy/provision", {
            method: "POST",
            signal: controller.signal,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
        }
        router.refresh();
        try {
          await sleep(RETRY_DELAYS_MS[i], controller.signal);
        } catch {
          return;
        }
      }
      setComplete(true);
    })();

    return () => controller.abort();
  }, [router]);

  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center justify-center gap-5 py-12 text-center">
        <div className="rounded-full bg-primary/10 p-3">
          <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-primary" />
        </div>
        <div className="max-w-md space-y-2">
          <h3 className="text-lg font-semibold">Workspace is being provisioned</h3>
          <p className="text-sm text-muted-foreground">
            We are creating your MetricGuard workspace and license. This usually finishes in a few
            seconds after organization creation.
          </p>
          <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
            {complete
              ? "Automatic checks finished. Refresh once more if the workspace is still not ready."
              : `Checking provisioning status (${Math.max(attempt, 1)}/${RETRY_DELAYS_MS.length})...`}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() => router.refresh()}
        >
          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
          Check again
        </Button>
      </CardContent>
    </Card>
  );
}
