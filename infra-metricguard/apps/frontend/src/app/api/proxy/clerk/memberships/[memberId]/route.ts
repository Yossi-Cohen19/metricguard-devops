// Spec 2 §8.2(d) + Risk #20 — proxy for Clerk org membership role changes.
// Self-demotion is BLOCKED, not warned. Caller must be org:admin.
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';

const ALLOWED_ROLES = new Set(['org:admin', 'org:viewer']);

async function loadMember(orgId: string, memberId: string, secret: string) {
  const res = await fetch(`https://api.clerk.com/v1/organizations/${orgId}/memberships/${memberId}`, {
    headers: { Authorization: `Bearer ${secret}` },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  return (await res.json()) as { public_user_data: { user_id: string }; role: string };
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  const session = await auth();
  if (!session.orgId || !session.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.orgRole !== 'org:admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { memberId } = await params;
  const body = await request.json().catch(() => null) as { role?: string } | null;
  if (!body || !body.role || !ALLOWED_ROLES.has(body.role)) {
    return NextResponse.json({ error: 'role must be org:admin or org:viewer' }, { status: 400 });
  }
  const secret = process.env.CLERK_SECRET_KEY ?? '';
  if (!secret) return NextResponse.json({ error: 'Server not configured' }, { status: 500 });
  const member = await loadMember(session.orgId, memberId, secret);
  if (!member) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (member.public_user_data.user_id === session.userId && member.role === 'org:admin' && body.role !== 'org:admin') {
    return NextResponse.json({ error: 'You cannot remove your own admin role' }, { status: 422 });
  }
  const res = await fetch(`https://api.clerk.com/v1/organizations/${session.orgId}/memberships/${memberId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: body.role }),
  });
  if (!res.ok) return NextResponse.json({ error: `Upstream ${res.status}` }, { status: res.status });
  return NextResponse.json(await res.json());
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ memberId: string }> }) {
  const session = await auth();
  if (!session.orgId || !session.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.orgRole !== 'org:admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const { memberId } = await params;
  const secret = process.env.CLERK_SECRET_KEY ?? '';
  if (!secret) return NextResponse.json({ error: 'Server not configured' }, { status: 500 });
  const member = await loadMember(session.orgId, memberId, secret);
  if (!member) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (member.public_user_data.user_id === session.userId) {
    return NextResponse.json({ error: 'You cannot remove your own membership' }, { status: 422 });
  }
  const res = await fetch(`https://api.clerk.com/v1/organizations/${session.orgId}/memberships/${memberId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${secret}` },
  });
  if (!res.ok) return NextResponse.json({ error: `Upstream ${res.status}` }, { status: res.status });
  return NextResponse.json({ deleted: true });
}
