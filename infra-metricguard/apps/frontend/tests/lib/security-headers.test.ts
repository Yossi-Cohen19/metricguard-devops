import { describe, expect, it } from 'vitest';

import nextConfig from '../../next.config';
import { buildCsp } from '@/middleware';

describe('Phase 6 security headers', () => {
  it('keeps the static defense-in-depth header set on every route', async () => {
    const headerRules = (await nextConfig.headers?.()) ?? [];
    const allRoutes = headerRules.find((rule) => rule.source === '/(.*)');

    expect(allRoutes, 'missing all-route security header rule').toBeDefined();
    const headers = new Map(allRoutes?.headers.map((header) => [header.key, header.value]));

    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(headers.get('Strict-Transport-Security')).toBe(
      'max-age=63072000; includeSubDomains; preload',
    );
  });

  it('builds a nonce CSP and refuses unsafe-eval in production', () => {
    const oldNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const csp = buildCsp('phase6-nonce');

      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'nonce-phase6-nonce' 'strict-dynamic' 'self'");
      expect(csp).toContain('https://clerk.metricguard.io');
      expect(csp).toContain('https://accounts.metricguard.io');
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain('frame-src https://*.clerk.com');
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("form-action 'self'");
      expect(csp).not.toContain("'unsafe-eval'");
    } finally {
      process.env.NODE_ENV = oldNodeEnv;
    }
  });

  it('keeps unsafe-eval limited to the local development CSP', () => {
    const oldNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      expect(buildCsp('phase6-nonce')).toContain("'unsafe-eval'");
    } finally {
      process.env.NODE_ENV = oldNodeEnv;
    }
  });
});
