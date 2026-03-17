import { NextResponse } from "next/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";
const LICENSE_KEY = process.env.MG_LICENSE_KEY || "mg_pro_k8s7x9m2p4q6r1w3y5z0a8b";

export async function GET() {
  const res = await fetch(`${API_URL}/api/v1/integrations`, {
    headers: {
      "Content-Type": "application/json",
      "X-License-Key": LICENSE_KEY,
    },
    cache: "no-store",
  });

  const data = await res.json();
  return NextResponse.json(data, { status: res.status });
}
