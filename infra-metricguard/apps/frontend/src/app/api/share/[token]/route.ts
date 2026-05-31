import { resolveShareLink } from '@/lib/canva/share-links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await ctx.params;
  const link = await resolveShareLink(token);
  if (!link) {
    return new Response('share link revoked', { status: 410, headers: { 'x-robots-tag': 'noindex, nofollow' } });
  }
  if (link.expiresAt < Date.now()) {
    return new Response('share link expired', { status: 410, headers: { 'x-robots-tag': 'noindex, nofollow' } });
  }
  const u = new URL(req.url);
  const upstream = await fetch(`${u.protocol}//${u.host}${link.payloadUrl}`);
  const headers = new Headers(upstream.headers);
  headers.set('x-robots-tag', 'noindex, nofollow');
  headers.set('cache-control', 'private, max-age=300');
  return new Response(upstream.body, { status: upstream.status, headers });
}
