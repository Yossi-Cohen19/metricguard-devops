// Spec 2 §8.2(c) — read-only heartbeat. 404 from upstream → 200 + null body
// (frontend renders 'Never fired' rather than an error state).
import { NextRequest, NextResponse } from 'next/server';

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || 'https://api.metricguard.io';
const ALLOWED_PROVIDERS = new Set(['slack', 'jira']);

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import('@/lib/api-server');
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!ALLOWED_PROVIDERS.has(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }
  const licenseKey = await getLicenseKey();
  if (!licenseKey) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const res = await fetch(`${API_URL}/api/v1/integrations/${provider}/last`, {
    headers: { 'X-License-Key': licenseKey },
  });
  if (res.status === 404) {
    return NextResponse.json({ last_fired_at: null, last_reference: null });
  }
  if (!res.ok) {
    return NextResponse.json({ error: `Upstream ${res.status}` }, { status: res.status });
  }
  return NextResponse.json(await res.json());
}
