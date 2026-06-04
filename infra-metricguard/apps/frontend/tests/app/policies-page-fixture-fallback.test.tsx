// Plan 4 Phase 2 Task 9.3 — /policies dev-only fixture fallback wiring.
//
// When NODE_ENV=development AND upstream fetchPolicyResults returns []:
//   - The page must substitute getPoliciesFixture() (Task 9.2) and render
//     the populated path (Evaluation History + fixture rows + Active policy
//     + ViolationToFindingsBridge + DriftRibbon).
// In production this code path stays inert — empty upstream → PolicyEmptyState.
//
// This test exercises `renderPoliciesPage` directly (a named export on the
// page module) and renders to a string via react-dom/server so the assertions
// stay framework-agnostic.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { renderToString } from 'react-dom/server';
import React from 'react';

vi.mock('@/lib/auth-helper', () => ({ safeAuth: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn().mockResolvedValue('mg_dev_key'),
}));
vi.mock('@/lib/api', async (orig) => {
  const mod = (await orig()) as Record<string, unknown>;
  return { ...mod, fetchPolicyResults: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/lib/demo-mode/get-demo-mode', () => ({
  getDemoMode: vi.fn().mockResolvedValue(false),
}));

describe('renderPoliciesPage — dev-only fixture fallback (Plan 4 Phase 2 Task 9.3)', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  beforeAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
  });
  afterAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
  });

  it('renders Evaluation History + fixture row + Active policy + bridge + drift ribbon when upstream is empty in dev', async () => {
    const mod = await import('@/app/(dashboard)/policies/_render');
    expect(typeof mod.renderPoliciesPage).toBe('function');
    const ui = (await mod.renderPoliciesPage()) as React.ReactElement;
    const html = renderToString(ui);

    // Evaluation History card header.
    expect(html).toContain('Evaluation History');
    // Fixture row repository (Task 9.2 row 1+2 are `acme/billing-service`).
    expect(html).toContain('billing-service');
    // PolicySourcePanel renders "Active policy" trigger.
    expect(html).toContain('Active policy');
    // ViolationToFindingsBridge for row 2 (3 finding_ids).
    expect(html).toMatch(/View\s+3\s+findings/);
    // DriftRibbon copy — actual surface string is "Policy changed on …".
    expect(html).toContain('Policy changed on');
  });
});
