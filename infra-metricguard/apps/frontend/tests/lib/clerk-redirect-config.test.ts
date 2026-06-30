import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function read(path: string) {
  return readFileSync(path, 'utf8');
}

describe('Clerk production auth build config', () => {
  it('uses current Clerk redirect props on hosted auth pages', () => {
    const signInPage = read('src/app/(auth)/sign-in/[[...sign-in]]/page.tsx');
    const signUpPage = read('src/app/(auth)/sign-up/[[...sign-up]]/page.tsx');

    expect(signInPage).toContain('fallbackRedirectUrl={AUTH_FALLBACK_URL}');
    expect(signInPage).toContain('signUpFallbackRedirectUrl={AUTH_FALLBACK_URL}');
    expect(signUpPage).toContain('fallbackRedirectUrl={AUTH_FALLBACK_URL}');
    expect(signUpPage).toContain('signInFallbackRedirectUrl={AUTH_FALLBACK_URL}');
    expect(`${signInPage}\n${signUpPage}`).not.toMatch(/afterSign(?:In|Up)Url/);
  });

  it('keeps frontend Docker builds on non-deprecated Clerk env names', () => {
    const dockerfile = read('Dockerfile');

    expect(dockerfile).toContain('NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL');
    expect(dockerfile).toContain('NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL');
    expect(dockerfile).toContain('ARG METRICGUARD_BUILD_ENV=production');
    expect(dockerfile).toContain('RUN node scripts/validate-public-build-env.mjs');
    expect(dockerfile).not.toMatch(/NEXT_PUBLIC_CLERK_AFTER_SIGN_(?:IN|UP)_URL/);
  });

  it('requires staging CI builds to use the staging Clerk key family', () => {
    const workflow = read('../../../.github/workflows/deploy-frontend.yml');

    expect(workflow).toContain('Validate staging Clerk publishable key');
    expect(workflow).toContain('METRICGUARD_BUILD_ENV=staging');
    expect(workflow).toContain('NEXT_PUBLIC_API_URL=https://staging-api.metricguard.io');
    expect(workflow).toContain('pk_test_*');
  });
});
