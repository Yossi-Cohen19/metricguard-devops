import { NextRequest, NextResponse } from "next/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";

// For local dev without Clerk, use a hardcoded license key.
// In production this would come from Clerk org metadata.
const LICENSE_KEY = process.env.MG_LICENSE_KEY || "mg_pro_k8s7x9m2p4q6r1w3y5z0a8b";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const res = await fetch(`${API_URL}/api/v1/findings/${id}/jira`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-License-Key": LICENSE_KEY,
    },
  });

  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
