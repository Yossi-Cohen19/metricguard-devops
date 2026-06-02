"use server";

import { bulkUpdateFindings } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { withServerAction, isServerActionError } from "@/lib/server-action-wrapper";

export async function bulkUpdateFindingsAction(
  ids: string[],
  status: "suppressed" | "resolved" | "open",
): Promise<{ success: boolean; updated: number; error?: string }> {
  // Audit batch rank=29 — wrap in withServerAction so a raw fetch throw
  // (e.g. "getaddrinfo ENOTFOUND api.metricguard.io") never reaches the
  // browser. The wrapper emits one structured stdout JSON line carrying
  // {action, orgId, userId, ids_count, err_message, err_name} and
  // returns a fixed user-facing string in its place.
  const result = await withServerAction(
    "bulkUpdateFindingsAction",
    { idsCount: ids.length },
    async () => {
      const licenseKey = await getOrgLicenseKey();
      if (!licenseKey) {
        // Soft client-actionable error — return shape, not throw, so the
        // structured log doesn't mark a routine "not signed in" as an error.
        return { __serverActionError: "No license key configured" };
      }
      const r = await bulkUpdateFindings(licenseKey, ids, status);
      return { success: true as const, updated: r.updated };
    },
  );
  if (isServerActionError(result)) {
    return { success: false, updated: 0, error: result.__serverActionError };
  }
  return result;
}
