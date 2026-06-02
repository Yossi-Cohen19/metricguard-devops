import { NextResponse } from 'next/server';
import { fetchAutoRefill, updateAutoRefill } from '@/lib/credits/api';

export async function GET() {
  try { return NextResponse.json(await fetchAutoRefill()); }
  catch (e) {
    const msg = (e as Error).message;
    if (msg === 'no_license') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

// Audit batch rank=20 — body shape guard. AutoRefillState has three optional
// fields (Partial<AutoRefillState> on the wire). Anything else is rejected
// with 400 so the upstream sees a clean envelope. Hand-rolled to avoid
// pulling zod into the dashboard bundle for a 3-field schema.
function validateAutoRefillPatch(input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; reason: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, reason: 'body must be an object' };
  }
  const ALLOWED = new Set(['enabled', 'threshold_credits', 'payment_method_last4']);
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED.has(key)) return { ok: false, reason: `unknown field: ${key}` };
  }
  if ('enabled' in record && typeof record.enabled !== 'boolean') {
    return { ok: false, reason: 'enabled must be boolean' };
  }
  if ('threshold_credits' in record) {
    const v = record.threshold_credits;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 100) {
      return { ok: false, reason: 'threshold_credits must be integer 1-100' };
    }
  }
  if ('payment_method_last4' in record) {
    const v = record.payment_method_last4;
    if (v !== null && (typeof v !== 'string' || !/^\d{4}$/.test(v))) {
      return { ok: false, reason: 'payment_method_last4 must be null or four digits' };
    }
  }
  return { ok: true, value: record };
}

export async function PATCH(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid json body' }, { status: 400 });
  }
  const guard = validateAutoRefillPatch(raw);
  if (!guard.ok) {
    return NextResponse.json({ error: guard.reason }, { status: 400 });
  }
  try {
    return NextResponse.json(await updateAutoRefill(guard.value));
  } catch (e) {
    const msg = (e as Error).message;
    // Audit batch rank=20 — match GET's no_license → 401 behavior. Pre-fix
    // PATCH catch wrapped every error to 502, including a missing license
    // that the dashboard could have handled by redirecting to sign-in.
    if (msg === 'no_license') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
