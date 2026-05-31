import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { exchangeCodeForToken } from '@/lib/canva/client';
import { saveToken } from '@/lib/canva/token-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

export async function GET(req: Request): Promise<Response> {
  const { orgId } = await auth();
  if (!orgId) return new NextResponse('unauthorized', { status: 401 });

  const u = new URL(req.url);
  const code = u.searchParams.get('code');
  const state = u.searchParams.get('state');
  const cookieState = readCookie(req, 'mg_canva_state');
  const verifier = readCookie(req, 'mg_canva_verifier');
  const cookieOrg = readCookie(req, 'mg_canva_org');
  if (!code || !state || !cookieState || !verifier || state !== cookieState || cookieOrg !== orgId) {
    return new NextResponse('invalid oauth callback', { status: 400 });
  }

  const tok = await exchangeCodeForToken({
    clientId: process.env.CANVA_CLIENT_ID!,
    clientSecret: process.env.CANVA_CLIENT_SECRET!,
    code,
    redirectUri: process.env.CANVA_REDIRECT_URI!,
    codeVerifier: verifier,
  });

  await saveToken({
    orgId,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: Date.now() + tok.expires_in * 1000,
  });

  return new NextResponse(null, {
    status: 307,
    headers: { location: '/settings?canva=connected' },
  });
}
