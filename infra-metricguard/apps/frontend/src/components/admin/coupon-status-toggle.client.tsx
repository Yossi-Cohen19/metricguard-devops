"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

// Coupon revocation (BETA_PLAN v2 §2.3 G1). The Active/Disabled badge existed
// but nothing could change it: `coupons.active` had no writer, so a published
// promo code could only be stopped by waiting out its expiry. This wires the
// badge to POST /api/proxy/admin/coupons/{code}/set-active, following the same
// safety envelope as the other founder mutations — confirmation modal, typed
// reason (recorded in the admin audit log), UUID action_id for idempotency.
//
// An EXPIRED coupon renders the badge alone: expiry already stops redemption
// ([coupons.go] returns 410 coupon_expired before the active check matters),
// so a toggle there would imply a control it does not have.

export function CouponStatusToggle({
  code,
  active,
  expired,
}: {
  code: string;
  active: boolean;
  expired: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    reasonRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) close();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting]);

  function close() {
    if (submitting) return;
    setOpen(false);
    setReason("");
    returnFocusRef.current?.focus();
    returnFocusRef.current = null;
  }

  async function confirm() {
    if (!reason.trim()) {
      toast.error("A reason is required.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/proxy/admin/coupons/${encodeURIComponent(code)}/set-active`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action_id: crypto.randomUUID(),
            reason: reason.trim(),
            active: !active,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || `Failed (${res.status})`);
        return;
      }
      toast.success(
        data?.already_applied
          ? "Already applied (no change)."
          : active
            ? `Coupon ${code} disabled — no further redemptions.`
            : `Coupon ${code} re-enabled.`,
      );
      setOpen(false);
      setReason("");
      router.refresh();
    } catch {
      toast.error("Network error — please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  if (expired) {
    return (
      <Badge
        variant="outline"
        className="border-muted-foreground/30 text-muted-foreground"
      >
        Expired
      </Badge>
    );
  }

  return (
    <>
      <div className="flex items-center gap-2">
        {active ? (
          <Badge variant="success">Active</Badge>
        ) : (
          <Badge variant="outline">Disabled</Badge>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          data-testid={`coupon-toggle-${code}`}
        >
          {active ? "Disable" : "Enable"}
        </Button>
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="coupon-toggle-title"
          aria-describedby="coupon-toggle-description"
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-card p-6 shadow-2xl">
            <div>
              <h2 id="coupon-toggle-title" className="text-lg font-semibold">
                {active ? `Disable coupon ${code}?` : `Re-enable coupon ${code}?`}
              </h2>
              <p
                id="coupon-toggle-description"
                className="mt-1 text-sm text-muted-foreground"
              >
                {active
                  ? "New redemptions are refused immediately. Credits already granted are NOT reversed — redemption is a one-way wallet top-up."
                  : "The code accepts redemptions again, subject to its existing expiry and redemption cap."}
              </p>
            </div>

            <div className="block space-y-1">
              <label
                htmlFor="coupon-toggle-reason"
                className="text-xs font-medium text-muted-foreground"
              >
                Reason (required — recorded in the audit log)
              </label>
              <textarea
                id="coupon-toggle-reason"
                ref={reasonRef}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="e.g. redemption-rate alarm fired — pausing the beta code"
                className="w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={close} disabled={submitting}>
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={confirm}
                disabled={submitting || !reason.trim()}
              >
                {submitting ? "Working…" : "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
