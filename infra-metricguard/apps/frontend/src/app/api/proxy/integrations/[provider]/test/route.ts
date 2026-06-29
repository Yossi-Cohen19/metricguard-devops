// Spec 2 §8.2(c) — fires a synthetic CRITICAL through the upstream integration
// with test_mode: true so on-call doesn't page. Subject prefix '[TEST]'.
import { NextRequest, NextResponse } from 'next/server';

import { safeAuth } from '@/lib/auth-helper';
import { hasPermission } from '@/lib/roles';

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

export async function POST(_request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { orgRole } = await safeAuth();
  if (!orgRole || !hasPermission(orgRole, 'settings:manage')) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const { provider } = await params;
  if (!ALLOWED_PROVIDERS.has(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }
  const licenseKey = await getLicenseKey();
  if (!licenseKey) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const internalToken = process.env.MG_INTERNAL_PROVISION_TOKEN;
  const res = await fetch(`${API_URL}/api/v1/integrations/${provider}/test`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-License-Key': licenseKey,
      ...(internalToken ? { 'X-Internal-Provision-Token': internalToken } : {}),
    },
    body: JSON.stringify({
      test_mode: true,
      subject_prefix: '[TEST]',
      severity: 'critical',
      synthetic: true,
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return NextResponse.json({ error: `Upstream ${res.status}: ${text.slice(0, 200)}` }, { status: res.status });
  }
  return NextResponse.json(await res.json().catch(() => ({})));
}
