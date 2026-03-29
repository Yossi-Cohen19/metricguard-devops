"use client";

import { useState, useEffect, useRef } from "react";
import { Copy, Eye, EyeOff, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

interface Props {
  isAdmin: boolean;
  orgId: string;
  licenseKey: string | null;
}

export function LicenseKeyManager({ isAdmin, orgId, licenseKey: initialKey }: Props) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [licenseKey, setLicenseKey] = useState(initialKey);
  const [retrying, setRetrying] = useState(!initialKey);
  const abortRef = useRef<AbortController | null>(null);

  // If no key on first load, ensure provisioning happened (fallback for missed webhooks),
  // then poll until the server-side Clerk metadata refresh picks up the key.
  useEffect(() => {
    if (initialKey) return;

    const controller = new AbortController();
    abortRef.current = controller;

    (async () => {
      setRetrying(true);

      // Step 1: Trigger provisioning (idempotent — safe to call multiple times)
      try {
        await fetch("/api/proxy/provision", {
          method: "POST",
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Continue to polling even if provision call fails
      }

      // Step 2: Poll for the key to appear in Clerk metadata
      for (let attempt = 0; attempt < 5; attempt++) {
        if (controller.signal.aborted) return;
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        if (controller.signal.aborted) return;
        try {
          const res = await fetch("/api/proxy/license-key-check", {
            signal: controller.signal,
          });
          if (res.ok) {
            const data = await res.json();
            if (data.license_key) {
              setLicenseKey(data.license_key);
              setRetrying(false);
              return;
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          // Continue retrying on other errors
        }
      }
      setRetrying(false);
    })();

    return () => {
      controller.abort();
    };
  }, [initialKey]);

  if (!licenseKey && retrying) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-4 py-3">
        <Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--primary))]" />
        <div>
          <p className="text-sm font-medium text-[hsl(var(--foreground))]">
            Generating your license key...
          </p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            This may take a few seconds after creating your organization.
          </p>
        </div>
      </div>
    );
  }

  if (!licenseKey) {
    return (
      <div className="rounded-lg border border-[hsl(var(--warning)/0.3)] bg-[hsl(var(--warning)/0.05)] px-4 py-3">
        <p className="text-sm font-medium text-[hsl(var(--foreground))]">
          No license key found
        </p>
        <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
          Your license key may still be provisioning. Try refreshing the page.
          If this persists, contact support.
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-2 flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] px-3 py-1.5 text-xs font-medium text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))]"
        >
          <RefreshCw className="h-3 w-3" />
          Refresh page
        </button>
      </div>
    );
  }

  const maskedKey = licenseKey.slice(0, 7) + "*".repeat(licenseKey.length - 7);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(licenseKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerate = () => {
    toast.info("Key regeneration is not yet available. Contact support.");
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="flex-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-4 py-2.5 font-mono text-sm">
          {revealed ? licenseKey : maskedKey}
        </div>
        <button
          onClick={() => setRevealed(!revealed)}
          className="rounded-lg border border-[hsl(var(--border))] p-2.5 text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))]"
          title={revealed ? "Hide" : "Reveal"}
        >
          {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        <button
          onClick={handleCopy}
          className="rounded-lg border border-[hsl(var(--border))] p-2.5 text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))]"
          title="Copy to clipboard"
        >
          <Copy className="h-4 w-4" />
        </button>
      </div>

      {copied && (
        <p className="text-xs text-[hsl(var(--success))]">Copied to clipboard</p>
      )}

      {isAdmin && (
        <button
          onClick={handleRegenerate}
          className="flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] px-4 py-2 text-sm font-medium text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Regenerate Key
        </button>
      )}

      {!isAdmin && (
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          Contact your organization admin to regenerate the license key.
        </p>
      )}
    </div>
  );
}
