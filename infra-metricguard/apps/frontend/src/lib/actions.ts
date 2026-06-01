"use server";

import { bulkUpdateFindings } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";

export async function bulkUpdateFindingsAction(
  ids: string[],
  status: "suppressed" | "resolved" | "open"
): Promise<{ success: boolean; updated: number; error?: string }> {
  try {
    const licenseKey = await getOrgLicenseKey();
    if (!licenseKey) {
      return { success: false, updated: 0, error: "No license key configured" };
    }
    const result = await bulkUpdateFindings(licenseKey, ids, status);
    return { success: true, updated: result.updated };
  } catch (err) {
    return {
      success: false,
      updated: 0,
      error: err instanceof Error ? err.message : "Failed to update findings",
    };
  }
}
