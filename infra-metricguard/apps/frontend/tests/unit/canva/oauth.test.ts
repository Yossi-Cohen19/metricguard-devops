import { describe, it, expect } from 'vitest';
import {
  generateCodeVerifier,
  deriveCodeChallenge,
  buildAuthorizeUrl,
  CANVA_SCOPES,
} from '@/lib/canva/oauth';

describe('canva/oauth PKCE helpers', () => {
  it('generates a code verifier 43-128 chars, URL-safe', () => {
    const v = generateCodeVerifier();
    expect(v.length).toBeGreaterThanOrEqual(43);
    expect(v.length).toBeLessThanOrEqual(128);
    expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
  });

  it('derives SHA-256 base64url code challenge with no padding', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const challenge = await deriveCodeChallenge(verifier);
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(challenge).not.toContain('=');
    expect(challenge).not.toContain('+');
    expect(challenge).not.toContain('/');
  });

  it('builds authorize URL with the 6 free-tier scopes and PKCE params', () => {
    const url = buildAuthorizeUrl({
      clientId: 'OC-AZ123',
      redirectUri: 'https://dashboard.metricguard.io/api/canva/oauth/callback',
      state: 'st_abc',
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    });
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://www.canva.com/api/oauth/authorize');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('client_id')).toBe('OC-AZ123');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe(CANVA_SCOPES.join(' '));
    expect(CANVA_SCOPES).toEqual([
      'design:content:read',
      'design:content:write',
      'design:meta:read',
      'asset:read',
      'asset:write',
      'profile:read',
    ]);
  });
});
