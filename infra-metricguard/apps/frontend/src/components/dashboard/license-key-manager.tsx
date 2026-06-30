"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Eye, EyeOff, Loader2, RefreshCw, Shield } from "lucide-react";
import { toast } from "sonner";
import { LicenseBadge } from "@/components/dashboard/license-badge";
import { displayTierForLicense } from "@/lib/license/tier";
import { maskKey } from "@/lib/settings/mask-key";
import { cn } from "@/lib/utils";

interface Props {
  isAdmin: boolean;
  orgId: string;
  licenseKey: string | null;
  /**
   * Tier from licenses.tier DB column (NOT inferred from key prefix).
   * See lib/license/tier.ts for the contract — Plan 4 Phase 1 Task 6.15.
   */
  tier?: string | null;
}

const REGENERATE_CONFIRM_TOKEN = "ROTATE";
const PAID_TIERS = new Set(["credits", "enterprise", "pro"]);

function shouldUseClientTier(clientTier: string | null, serverTier: string | null | undefined): boolean {
  if (!clientTier) return false;
  if (!serverTier) return true;
  const client = clientTier.toLowerCase();
  const server = serverTier.toLowerCase();
  if (server === "enterprise" || server === "pro") {
    return client === "enterprise" || client === "pro";
  }
  return !(client === "free" && PAID_TIERS.has(server));
}

export function LicenseKeyManager({ isAdmin, orgId, licenseKey: initialKey, tier }: Props) {
  const router = useRouter();
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [licenseKey, setLicenseKey] = useState(initialKey);
  // Only users with license:manage (isAdmin) ever poll/reveal the raw key.
  const [retrying, setRetrying] = useState(isAdmin && !initialKey);

  // Plan 4 Phase 1 Task 6.15 iteration — client-side tier-check fallback.
  // The server-rendered `tier` prop comes from Clerk public_metadata, which
  // can lag the DB by 60s+ on tier changes. /api/proxy/billing/tier-check
  // hits the same endpoint the sidebar uses (DB-backed). When both sources
  // disagree, the client-side value wins because it's the most recent.
  const [clientTier, setClientTier] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/proxy/billing/tier-check", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || controller.signal.aborted) return;
        if (typeof d.tier === "string") setClientTier(d.tier);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const effectiveTier = shouldUseClientTier(clientTier, tier) ? clientTier : tier ?? clientTier ?? null;
  const displayTier = displayTierForLicense(effectiveTier, Boolean(licenseKey));
  const [regenState, setRegenState] = useState<
    | { stage: "idle" }
    | { stage: "confirming" }
    | { stage: "rotating" }
    | { stage: "shown"; key: string }
  >({ stage: "idle" });
  const [confirmInput, setConfirmInput] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  // If no key on first load, ensure provisioning happened (fallback for missed webhooks),
  // then poll until the server-side Clerk metadata refresh picks up the key.
  useEffect(() => {
    // Viewers (no license:manage) must never fetch the raw key client-side.
    if (initialKey || !isAdmin) return;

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
              router.refresh();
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
  }, [initialKey, isAdmin, router]);

  // Viewers without license:manage never see, reveal, or copy the raw key.
  // The key is not even sent to their browser (settings/page.tsx passes null).
  if (!isAdmin) {
    return (
      <div className="space-y-3">
        {/* Plan 4 Phase 1 Task 6.15 iteration — viewers ALSO see the tier
            badge. Without this, a viewer on an Enterprise org sees no
            tier indicator anywhere (Yossi-flagged). */}
        <LicenseBadge tier={effectiveTier} />
        <div className="flex items-center gap-3 rounded-lg border border-border bg-muted px-4 py-3">
          <Shield className="h-4 w-4 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium text-foreground">
              License key is managed by organization admins
            </p>
            <p className="text-xs text-muted-foreground">
              Ask an admin (Manage Licenses permission) to view or rotate the key.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!licenseKey && retrying) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border bg-muted px-4 py-3">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        <div>
          <p className="text-sm font-medium text-foreground">
            Generating your license key...
          </p>
          <p className="text-xs text-muted-foreground">
            This may take a few seconds after creating your organization.
          </p>
        </div>
      </div>
    );
  }

  if (!licenseKey) {
    return (
      <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3">
        <p className="text-sm font-medium text-foreground">
          Your license key isn&apos;t ready yet
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          We&apos;ve provisioned your organisation, but Clerk hasn&apos;t synced the
          metadata to your session yet — usually takes a few seconds. Refresh
          the page to pick it up. If this persists more than a minute, email{" "}
          <a href="mailto:support@metricguard.io" className="underline underline-offset-2">
            support@metricguard.io
          </a>
          .
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-2 flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          <RefreshCw className="h-3 w-3" />
          Refresh page
        </button>
      </div>
    );
  }

  // Plan 4 Phase 3 Inc 13 Task 13.4 (CRITICAL GAP-2) — fixes the "mg_basi*****"
  // support-ticket bug. The previous prefix-mask leaked the literal `mg_basic`
  // body even for orgs whose DB tier was already Enterprise. The new
  // tier-decoupled maskKey() emits `Enterprise key · mg_••••5f3a`, sourcing
  // the tier from licenses.tier (DB) and showing only the last-4 of the key.
  const maskedKey = maskKey(licenseKey, displayTier);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(licenseKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerate = () => {
    setConfirmInput("");
    setRegenState({ stage: "confirming" });
  };

  const performRegenerate = async () => {
    if (confirmInput !== REGENERATE_CONFIRM_TOKEN) return;
    setRegenState({ stage: "rotating" });
    try {
      const res = await fetch("/api/proxy/license/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body.error || "Failed to regenerate key");
        setRegenState({ stage: "idle" });
        return;
      }
      const data = await res.json();
      if (typeof data.key !== "string") {
        toast.error("Server response missing new key");
        setRegenState({ stage: "idle" });
        return;
      }
      setLicenseKey(data.key);
      setRegenState({ stage: "shown", key: data.key });
    } catch {
      toast.error("Could not reach licensing API");
      setRegenState({ stage: "idle" });
    }
  };

  const cancelRegenerate = () => {
    setConfirmInput("");
    setRegenState({ stage: "idle" });
  };

  const acknowledgeRegenerate = () => {
    setRegenState({ stage: "idle" });
    toast.success("New license key in effect. Update your CI secrets.");
  };

  const copyNewKey = async (key: string) => {
    await navigator.clipboard.writeText(key);
    toast.success("Copied to clipboard");
  };

  return (
    <div className="space-y-3">
      {/* Plan 4 Phase 1 Task 6.15 — tier badge sourced from licenses.tier DB
          column (via /api/proxy/billing/tier-check), with the server-rendered
          Clerk metadata as fallback. A mg_basic_* key linked to an enterprise
          tier still renders "Enterprise" here. */}
      <LicenseBadge tier={displayTier} maskedKey={maskedKey} />
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex-1 rounded-lg border px-4 py-2.5 font-mono text-sm transition-all duration-200",
            revealed
              ? "border-primary/40 bg-background/80 text-foreground ring-1 ring-primary/15"
              : "border-border bg-muted text-muted-foreground",
          )}
        >
          <span className={cn("block", revealed ? "break-all" : "truncate")}>
            {revealed ? licenseKey : maskedKey}
          </span>
        </div>
        {/* Audit batch rank=18 — icon-only buttons need a programmatic label
            for screen readers; the title attribute is a tooltip, not a name.
            aria-pressed mirrors the reveal toggle's state so AT users hear
            "pressed"/"not pressed" instead of just "button". */}
        <button
          onClick={() => setRevealed(!revealed)}
          aria-label={revealed ? "Hide license key" : "Reveal license key"}
          aria-pressed={revealed}
          className="rounded-lg border border-border p-2.5 text-muted-foreground transition-colors hover:bg-muted"
          title={revealed ? "Hide" : "Reveal"}
        >
          {revealed ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
        </button>
        <button
          onClick={handleCopy}
          aria-label={copied ? "Copied license key" : "Copy license key to clipboard"}
          className={cn(
            "rounded-lg border p-2.5 transition-colors",
            copied
              ? "border-success/35 bg-success/10 text-success"
              : "border-border text-muted-foreground hover:bg-muted",
          )}
          title={copied ? "Copied" : "Copy to clipboard"}
        >
          {copied ? (
            <Check aria-hidden="true" className="h-4 w-4" />
          ) : (
            <Copy aria-hidden="true" className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Audit batch rank=18 — aria-live so the transient confirmation is
          announced when it appears (the toast is visual-only at this size). */}
      {copied && (
        <p aria-live="polite" className="text-xs text-success">Copied to clipboard</p>
      )}

      {isAdmin && (
        <button
          onClick={handleRegenerate}
          className="flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Regenerate Key
        </button>
      )}

      {!isAdmin && (
        <p className="text-xs text-muted-foreground">
          Contact your organization admin to regenerate the license key.
        </p>
      )}

      {regenState.stage !== "idle" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="license-regen-title"
          aria-describedby="license-regen-desc"
          // rank=58: NO onClick close handler on the overlay so an outside
          // click during 'rotating' cannot abandon an in-flight JWT
          // rotation. The 'confirming' and 'success' stages have their
          // own explicit close buttons; 'rotating' has no close affordance
          // by design.
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-card p-6 shadow-2xl">
            {regenState.stage === "confirming" && (
              <>
                <div className="flex items-start gap-3">
                  <div className="rounded-full bg-warning/10 p-2">
                    <Shield className="h-5 w-5 text-warning" />
                  </div>
                  <div className="space-y-1">
                    <h2 id="license-regen-title" className="text-lg font-semibold">Regenerate license key?</h2>
                    <p id="license-regen-desc" className="text-sm text-muted-foreground">
                      The current key will stop working <span className="text-foreground font-medium">immediately</span>.
                      Update your CI/CD secrets, GitHub Action, and any local <code className="font-mono text-xs">~/.metricguard/license.jwt</code> to the new value.
                    </p>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  <label htmlFor="regen-confirm" className="text-xs font-medium text-muted-foreground">
                    Type <code className="font-mono text-foreground">{REGENERATE_CONFIRM_TOKEN}</code> to confirm
                  </label>
                  <input
                    id="regen-confirm"
                    type="text"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    className="w-full rounded-lg border border-border bg-muted px-3 py-2 font-mono text-sm focus:border-warning focus:outline-none"
                    aria-label="Type ROTATE to confirm key regeneration"
                  />
                </div>
                <div className="mt-6 flex justify-end gap-2">
                  <button
                    onClick={cancelRegenerate}
                    className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={performRegenerate}
                    disabled={confirmInput !== REGENERATE_CONFIRM_TOKEN}
                    className="rounded-lg bg-warning px-4 py-2 text-sm font-medium text-warning-foreground transition-colors hover:bg-warning/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Regenerate
                  </button>
                </div>
              </>
            )}

            {regenState.stage === "rotating" && (
              <div className="flex items-center gap-3 py-4">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <p className="text-sm">Rotating key…</p>
              </div>
            )}

            {regenState.stage === "shown" && (
              <>
                <div className="flex items-start gap-3">
                  <div className="rounded-full bg-success/10 p-2">
                    <Check className="h-5 w-5 text-success" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold">New license key</h2>
                    <p className="text-sm text-muted-foreground">
                      Copy this now — you will not see the full value again.
                    </p>
                  </div>
                </div>
                <pre className="mt-4 overflow-x-auto rounded-lg border border-border bg-muted px-3 py-3 text-xs font-mono">
                  {regenState.key}
                </pre>
                <div className="mt-6 flex justify-end gap-2">
                  <button
                    onClick={() => copyNewKey(regenState.key)}
                    className="flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </button>
                  <button
                    onClick={acknowledgeRegenerate}
                    className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    I&apos;ve saved this key
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
