import { NextResponse } from "next/server";

const MAX_BODY_BYTES = 4096;
const ALLOWED_NAMES = new Set(["LCP", "INP", "CLS", "FCP", "TTFB"]);

type VitalsPayload = {
  name?: unknown;
  value?: unknown;
  rating?: unknown;
  delta?: unknown;
  id?: unknown;
  navigationType?: unknown;
  href?: unknown;
  ts?: unknown;
};

function isVitalsPayload(payload: unknown): payload is VitalsPayload {
  return typeof payload === "object" && payload !== null && !Array.isArray(payload);
}

function isValidMetric(payload: VitalsPayload): boolean {
  return (
    typeof payload.name === "string" &&
    ALLOWED_NAMES.has(payload.name) &&
    typeof payload.value === "number" &&
    Number.isFinite(payload.value) &&
    typeof payload.delta === "number" &&
    Number.isFinite(payload.delta) &&
    typeof payload.id === "string" &&
    payload.id.length > 0 &&
    payload.id.length <= 128
  );
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  if (!isVitalsPayload(payload) || !isValidMetric(payload)) {
    return NextResponse.json({ error: "invalid metric" }, { status: 400 });
  }

  // Phase 1 route decision: accept opt-in RUM beacons without persisting,
  // logging, or forwarding customer/browser data until the production
  // observability sink is selected in Phase 12.
  return new Response(null, { status: 204 });
}
