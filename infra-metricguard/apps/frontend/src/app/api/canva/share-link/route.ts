import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { createShareLink, SHARE_LINK_TTL_MS } from '@/lib/canva/share-links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Body { kind: 'card' | 'deck'; size?: 'square' | 'link' | 'story'; findingId?: string }

export async function POST(req: Request): Promise<Response> {
  const { orgId } = await auth();
  if (!orgId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  // rank=68: narrow body.kind before using it; an unexpected shape
  // (or non-JSON body) should 400, not crash on the buildShare path.
  let body: Body;
  try {
    const raw = (await req.json()) as Partial<Body>;
    if (raw.kind !== 'card' && raw.kind !== 'deck') {
      return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    body = raw as Body;
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const payloadUrl = body.kind === 'card'
    ? `/api/og/share-card/${body.size ?? 'square'}${body.findingId ? `?id=${encodeURIComponent(body.findingId)}` : ''}`
    : `/api/og/deck-slide/headline`;
  const link = await createShareLink({ orgId, kind: body.kind, payloadUrl });
  const url = new URL(req.url);
  return NextResponse.json({
    url: `${url.protocol}//${url.host}/api/share/${link.token}`,
    expires_at: link.expiresAt,
    ttl_days: Math.round(SHARE_LINK_TTL_MS / (24 * 3600 * 1000)),
  });
}
