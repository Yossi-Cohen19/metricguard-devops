"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

// P5-ADMIN-010/011 (Batch D): founder support actions on one org. Each opens a
// confirmation modal requiring a typed reason; on confirm it mints a UUID
// action_id (idempotency key) and POSTs through the admin mutation proxy. No
// one-click destructive action — the modal + required reason gate every change.

type ActionKind = "set-active" | "adjust-credits" | "grant-license";

const GRANT_TIERS = ["enterprise", "credits"] as const;

export function OrgAdminActions({
  orgId,
  active,
  tier,
  credits,
}: {
  orgId: string;
  active: boolean;
  tier: string;
  credits: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<ActionKind | null>(null);
  const [reason, setReason] = useState("");
  const [delta, setDelta] = useState(0);
  const [grantTier, setGrantTier] = useState<string>("enterprise");
  const [submitting, setSubmitting] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // a11y: focus the (required) reason field when a modal opens, and let Escape
  // cancel when no request is in flight. Keep Tab inside the modal and restore
  // focus to the trigger after close so keyboard users do not lose context.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    reasonRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        setOpen(null);
        setReason("");
        setDelta(0);
        setGrantTier("enterprise");
        returnFocusRef.current?.focus();
        returnFocusRef.current = null;
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting]);

  function reset() {
    setOpen(null);
    setReason("");
    setDelta(0);
    setGrantTier("enterprise");
    returnFocusRef.current?.focus();
    returnFocusRef.current = null;
  }
  function close() {
    if (!submitting) reset();
  }

  async function submit(path: string, body: Record<string, unknown>, okMsg: string) {
    if (!reason.trim()) {
      toast.error("A reason is required.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action_id: crypto.randomUUID(),
          reason: reason.trim(),
          ...body,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || `Failed (${res.status})`);
        return;
      }
      // Surface the effective new balance for credit adjustments — a revoke can
      // be partially floored at the org's reserved credits, so requested != applied.
      const balance =
        typeof data?.credits === "number" ? ` Balance: ${data.credits}.` : "";
      toast.success((data?.already_applied ? "Already applied (no change)." : okMsg) + balance);
      reset();
      router.refresh();
    } catch {
      toast.error("Network error — please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  const confirmDisabled =
    submitting || !reason.trim() || (open === "adjust-credits" && delta === 0);

  function onConfirm() {
    if (open === "set-active") {
      submit(
        `/api/proxy/admin/orgs/${orgId}/set-active`,
        { active: !active },
        active ? "Org disabled." : "Org re-enabled.",
      );
    } else if (open === "adjust-credits") {
      submit(`/api/proxy/admin/orgs/${orgId}/adjust-credits`, { delta }, "Credits adjusted.");
    } else if (open === "grant-license") {
      submit(`/api/proxy/admin/orgs/${orgId}/grant-license`, { tier: grantTier }, "License granted.");
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={active ? "outline" : "default"}
          size="sm"
          onClick={() => setOpen("set-active")}
          aria-haspopup="dialog"
        >
          {active ? "Disable org" : "Re-enable org"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setOpen("adjust-credits")}
          aria-haspopup="dialog"
        >
          Adjust credits
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setOpen("grant-license")}
          aria-haspopup="dialog"
        >
          Grant license
        </Button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="org-action-title"
          aria-describedby="org-action-description"
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm p-4"
        >
          <div
            ref={dialogRef}
            className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-card p-6 shadow-2xl"
          >
            <div>
              <h2 id="org-action-title" className="text-lg font-semibold">
                {open === "set-active" && (active ? "Disable this org?" : "Re-enable this org?")}
                {open === "adjust-credits" && "Adjust credits"}
                {open === "grant-license" && "Grant / set license tier"}
              </h2>
              <p id="org-action-description" className="mt-1 text-sm text-muted-foreground">
                {open === "set-active" &&
                  (active
                    ? "The org's license becomes inactive — uploads and entitlement are rejected until re-enabled."
                    : "Restores the org's license to active.")}
                {open === "adjust-credits" &&
                  `Current balance: ${credits}. Positive grants, negative revokes floor at reserved credits.`}
                {open === "grant-license" &&
                  `Current tier: ${tier}. Sets the entitlement tier and re-activates the org (effective immediately).`}
              </p>
            </div>

            {open === "adjust-credits" && (
              <div className="block space-y-1">
                <label
                  htmlFor="admin-credit-delta"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Delta (+grant / −revoke)
                </label>
                <input
                  id="admin-credit-delta"
                  type="number"
                  value={delta}
                  onChange={(e) => setDelta(parseInt(e.target.value, 10) || 0)}
                  className="w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm tabular-nums focus:outline-none"
                />
              </div>
            )}

            {open === "grant-license" && (
              <div className="block space-y-1">
                <label
                  htmlFor="admin-grant-tier"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Tier
                </label>
                <select
                  id="admin-grant-tier"
                  value={grantTier}
                  onChange={(e) => setGrantTier(e.target.value)}
                  className="w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm focus:outline-none"
                >
                  {GRANT_TIERS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="block space-y-1">
              <label
                htmlFor="admin-action-reason"
                className="text-xs font-medium text-muted-foreground"
              >
                Reason (required — recorded in the audit log)
              </label>
              <textarea
                id="admin-action-reason"
                ref={reasonRef}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="e.g. customer support ticket #1234"
                className="w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={close} disabled={submitting}>
                Cancel
              </Button>
              <Button size="sm" onClick={onConfirm} disabled={confirmDisabled}>
                {submitting ? "Working…" : "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
