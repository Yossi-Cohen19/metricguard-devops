// ============================================================================
// MetricGuard API Client — Server-side only
// ============================================================================
// Runs in Next.js Server Components / Server Actions.
// The license key is stored in the Clerk organization's metadata (set by admin
// in Settings). It never reaches the browser — all API calls are server-side.
// ============================================================================

import { auth } from "@clerk/nextjs/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";

interface ApiOptions {
  method?: string;
  body?: unknown;
  licenseKey: string;
}

async function apiCall<T>(path: string, opts: ApiOptions): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method || "GET",
    headers: {
      "Content-Type": "application/json",
      "X-License-Key": opts.licenseKey,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `API error: ${res.status}`);
  }

  return res.json();
}

/**
 * Get the organization's license key from Clerk org metadata.
 * This is set by an Admin in the Settings page and stored server-side
 * in Clerk's organization publicMetadata — never exposed to the client.
 */
export async function getOrgLicenseKey(): Promise<string> {
  const { orgId } = await auth();
  if (!orgId) throw new Error("No organization context");

  // In production, this would fetch from Clerk's org metadata API.
  // For now, we read from the org's public metadata set via Settings.
  const clerkApiKey = process.env.CLERK_SECRET_KEY;
  const res = await fetch(`https://api.clerk.com/v1/organizations/${orgId}`, {
    headers: { Authorization: `Bearer ${clerkApiKey}` },
    cache: "no-store",
  });

  if (!res.ok) throw new Error("Failed to fetch organization");

  const org = await res.json();
  const licenseKey = org.public_metadata?.metricguard_license_key;

  if (!licenseKey) throw new Error("No license key configured for this organization");
  return licenseKey;
}

// --- Typed API methods ---

export interface LicenseValidation {
  valid: boolean;
  tier?: string;
  org_id?: string;
  message?: string;
}

export interface SARIFSummary {
  id: string;
  repository: string;
  commit_sha: string;
  branch: string;
  tool_name: string;
  created_at: string;
}

export async function validateLicense(licenseKey: string): Promise<LicenseValidation> {
  return apiCall("/api/v1/license/validate", {
    method: "POST",
    body: { license_key: licenseKey },
    licenseKey,
  });
}

export async function fetchFindings(licenseKey: string): Promise<SARIFSummary[]> {
  return apiCall("/api/v1/sarif/reports", {
    licenseKey,
  });
}
