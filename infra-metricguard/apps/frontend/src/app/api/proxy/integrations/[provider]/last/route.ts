// Spec §8.2(c) — heartbeat proxy for IntegrationLastFired widget.
// Frontend-only DELTA (Plan 4 Phase 3 Inc 11.5): upstream endpoint
// /api/v1/integrations/{provider}/last is owned by the parallel SaaS
// session (migration 030_integration_last_alert_at.sql +
// IntegrationsHandler.Last in apps/api). Until those land, the upstream
// returns 404 and the SWR widget gracefully falls back to its empty-state
// placeholder. No frontend change is needed once SaaS ships.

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

export async function GET(_request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!ALLOWED_PROVIDERS.has(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }
  const licenseKey = await getLicenseKey();
  if (!licenseKey) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const res = await fetch(`${API_URL}/api/v1/integrations/${provider}/last`, {
      headers: { 'X-License-Key': licenseKey },
      cache: 'no-store',
    });
    if (!res.ok) {
      // 404 expected while the parallel SaaS session is still in flight —
      // pass status through so the SWR fetcher trips empty-state.
      return NextResponse.json({ error: `Upstream ${res.status}` }, { status: res.status });
    }
    return NextResponse.json(await res.json());
  } catch {
    return NextResponse.json({ error: 'Failed to reach API' }, { status: 502 });
  }
}
