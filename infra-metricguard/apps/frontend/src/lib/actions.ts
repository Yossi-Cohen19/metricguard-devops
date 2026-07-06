"use server";

import { bulkUpdateFindings } from "@/lib/api";
import { BulkUpdateFindingsChunkError } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { withServerAction, isServerActionError } from "@/lib/server-action-wrapper";

export type BulkUpdateFindingsActionResult =
  | { success: true; updated: number }
  | {
      success: false;
      updated: number;
      error?: string;
      committedIds?: string[];
      failedIds?: string[];
    };

export async function bulkUpdateFindingsAction(
  ids: string[],
  status: "suppressed" | "resolved" | "open",
): Promise<BulkUpdateFindingsActionResult> {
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
      try {
        const r = await bulkUpdateFindings(licenseKey, ids, status);
        return { success: true as const, updated: r.updated };
      } catch (error) {
        if (error instanceof BulkUpdateFindingsChunkError) {
          return {
            success: false as const,
            updated: error.updated,
            committedIds: error.committedIds,
            failedIds: error.failedIds,
            error: `${error.committedIds.length} committed; ${error.failedIds.length} remain selected for retry.`,
          };
        }
        throw error;
      }
    },
  );
  if (isServerActionError(result)) {
    return { success: false, updated: 0, error: result.__serverActionError };
  }
  return result;
}
