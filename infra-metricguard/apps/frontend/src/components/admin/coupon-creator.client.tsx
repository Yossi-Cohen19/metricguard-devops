"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ticket } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

// P5-ADMIN-010 (Batch D): founder coupon creator. A global promo coupon any org
// can redeem once. Reason is required (recorded in the admin audit log); the
// action_id makes a double-submit idempotent.

const inputCls =
  "w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm focus:outline-none";

export function CouponCreator() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [credits, setCredits] = useState(3);
  const [days, setDays] = useState(30);
  const [description, setDescription] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    if (!code.trim() || !reason.trim()) {
      toast.error("Code and reason are required.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/proxy/admin/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action_id: crypto.randomUUID(),
          reason: reason.trim(),
          code: code.trim(),
          description: description.trim(),
          credits,
          expires_in_days: days,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || `Failed (${res.status})`);
        return;
      }
      toast.success(
        data?.already_applied ? "Coupon already created." : `Coupon ${data.code} created.`,
      );
      setOpen(false);
      setCode("");
      setReason("");
      setDescription("");
      router.refresh();
    } catch {
      toast.error("Network error — please retry.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <Ticket aria-hidden="true" className="h-4 w-4" />
            Create coupon
          </span>
          <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)}>
            {open ? "Cancel" : "New coupon"}
          </Button>
        </CardTitle>
      </CardHeader>
      {open && (
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Code</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="LAUNCH50"
                className={inputCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Credits per redemption</span>
              <input
                type="number"
                value={credits}
                onChange={(e) => setCredits(parseInt(e.target.value, 10) || 0)}
                className={inputCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Expires in (days)</span>
              <input
                type="number"
                value={days}
                onChange={(e) => setDays(parseInt(e.target.value, 10) || 0)}
                className={inputCls}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">Description (optional)</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Launch promo"
                className={inputCls}
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-muted-foreground">
                Reason (required — recorded in the audit log)
              </span>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Q1 launch campaign"
                className={inputCls}
              />
            </label>
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              size="sm"
              onClick={submit}
              disabled={submitting || !code.trim() || !reason.trim()}
            >
              {submitting ? "Creating…" : "Create coupon"}
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  );
}
