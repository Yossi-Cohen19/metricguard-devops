"use client";

import { useState } from "react";
import { Copy, Eye, EyeOff, RefreshCw } from "lucide-react";

interface Props {
  isAdmin: boolean;
  orgId: string;
}

export function LicenseKeyManager({ isAdmin, orgId }: Props) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  // Placeholder — in production, fetched via server action from Clerk org metadata
  const licenseKey = "mg_pro_k8s7x9m2p4q6r1w3y5z0a8b";

  const maskedKey = licenseKey.slice(0, 7) + "*".repeat(licenseKey.length - 7);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(licenseKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
        <button className="flex items-center gap-2 rounded-lg border border-[hsl(var(--border))] px-4 py-2 text-sm font-medium text-[hsl(var(--muted-foreground))] transition-colors hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]">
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
