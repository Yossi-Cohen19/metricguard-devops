import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { randomBytes } from 'node:crypto';
import {
  buildAuthorizeUrl,
  deriveCodeChallenge,
  generateCodeVerifier,
} from '@/lib/canva/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request): Promise<Response> {
  const { orgId } = await auth();
  if (!orgId) return new NextResponse('unauthorized', { status: 401 });

  const clientId = process.env.CANVA_CLIENT_ID;
  const redirectUri = process.env.CANVA_REDIRECT_URI;
  if (!clientId || !redirectUri) return new NextResponse('canva env missing', { status: 500 });

  const state = randomBytes(16).toString('hex');
  const verifier = generateCodeVerifier();
  const challenge = await deriveCodeChallenge(verifier);

  const location = buildAuthorizeUrl({ clientId, redirectUri, state, codeChallenge: challenge });
  const res = NextResponse.redirect(location, { status: 307 });
  const cookieOpts = 'Path=/api/canva; Max-Age=600; HttpOnly; Secure; SameSite=Lax';
  res.headers.append('set-cookie', `mg_canva_state=${state}; ${cookieOpts}`);
  res.headers.append('set-cookie', `mg_canva_verifier=${verifier}; ${cookieOpts}`);
  res.headers.append('set-cookie', `mg_canva_org=${orgId}; ${cookieOpts}`);
  return res;
}
