// PATCH /api/proxy/org-metadata — updates Clerk publicMetadata.demo_mode.
// Server-side: never trusts the client for orgId; reads it from session.
// Spec 2 §8.2(a) — admin-only toggle.
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { ROLES } from '@/lib/roles';

export async function PATCH(request: NextRequest) {
  const session = await auth();
  if (!session.orgId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.orgRole !== ROLES.ADMIN) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { demo_mode?: boolean } | null;
  if (!body || typeof body.demo_mode !== 'boolean') {
    return NextResponse.json({ error: 'demo_mode boolean required' }, { status: 400 });
  }
  const clerkApiKey = process.env.CLERK_SECRET_KEY;
  if (!clerkApiKey) {
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }
  const res = await fetch(`https://api.clerk.com/v1/organizations/${session.orgId}/metadata`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${clerkApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ public_metadata: { demo_mode: body.demo_mode } }),
  });
  if (!res.ok) {
    return NextResponse.json({ error: `Clerk ${res.status}` }, { status: 502 });
  }
  return NextResponse.json({ demo_mode: body.demo_mode });
}
