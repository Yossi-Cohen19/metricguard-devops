import { NextResponse } from "next/server";

import { getAdminUserId } from "@/lib/admin-auth";
import { adminApiHeaders } from "@/lib/admin-headers";
import { safeAuth } from "@/lib/auth-helper";
import { hasPermission } from "@/lib/roles";

export const runtime = "nodejs";

// Plan 4 Phase 3 Inc 13 Task 13.8 — Stripe webhook drought remediation.
// Admin-gated test-webhook trigger. Tries the upstream Go API endpoint at
// POST /api/v1/admin/test-stripe-webhook. If the upstream returns 404 (the
// handler isn't shipped yet — this commit cannot add it per the cross-
// session boundary rule), we degrade gracefully to a structured
// "stripe_unreachable" response. The frontend SettingsHealthStrip reads
// that flag and (a) surfaces a toast to the admin and (b) emits the Sentry
// alert so the silent-drought failure mode is no longer silent.

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export async function POST() {
  try {
    const { orgRole } = await safeAuth();
    // Test-webhook trigger is destructive in spirit (writes an event to the
    // org's audit trail), so restrict to settings:manage (admin-only).
    // Viewers never trigger it.
    if (!orgRole || !hasPermission(orgRole, "settings:manage")) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    // Backend AdminGuard expects X-Admin-User-ID alongside the license key.
    // Phase 3 Deferred Item 5 shipped POST /api/v1/admin/test-stripe-webhook
    // (commit d3638a082) — the matching frontend admin auth header is added
    // here so the Test webhook button reaches success against an admin.
    const adminUserId = await getAdminUserId();
    if (!adminUserId) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${API_URL}/api/v1/admin/test-stripe-webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-License-Key": licenseKey,
          ...adminApiHeaders(adminUserId),
        },
        body: "{}",
        cache: "no-store",
      });
    } catch {
      // Network-level failure — typical when the upstream handler is not
      // yet shipped (Inc 13 cross-session boundary: Go API edits live in a
      // parallel SaaS LCFL session). Frontend treats this as "stripe
      // unreachable" and shows the Sentry-alerted hint instead.
      return NextResponse.json(
        {
          error: "stripe_unreachable",
          hint: "Upstream test-webhook endpoint not available — verify Stripe webhook in the Stripe dashboard.",
        },
        { status: 502 },
      );
    }

    if (upstream.status === 404) {
      // TODO(R934-SaaS, Inc 13 follow-up): add Go handler
      //   POST /api/v1/admin/test-stripe-webhook that triggers a
      //   `customer.created` test event against the org's test customer ID
      //   and returns { event_id }. Tracked in the Inc 13 handover Task
      //   13.8 — frontend lands here graceful-degraded.
      return NextResponse.json(
        {
          error: "stripe_unreachable",
          hint: "Upstream test-webhook endpoint not yet shipped — see Inc 13 Task 13.8 follow-up.",
        },
        { status: 502 },
      );
    }

    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      try {
        return NextResponse.json(JSON.parse(text), { status: upstream.status });
      } catch {
        return NextResponse.json(
          { error: `Upstream error: ${upstream.status}` },
          { status: upstream.status },
        );
      }
    }

    const data = await upstream.json().catch(() => ({}));
    return NextResponse.json({
      ok: true,
      ...data,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "internal",
        hint: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 },
    );
  }
}
