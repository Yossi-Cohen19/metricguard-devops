// Plan 4 Phase 2 Task 9.7 — /policies end-to-end SSR snapshot integration test.
//
// Single renderToString pass that asserts the four Spec 2 §6.2 HIGH surfaces
// paint together on first load when upstream is empty in dev:
//
//   GAP 1 — DriftRibbon                (Task 4.4 / 4.8)
//   GAP 2 — ScopeMatrixCard            (Task 4.5)
//   GAP 3 — PolicySourcePanel          (Task 4.7)
//   GAP 4 — ViolationToFindingsBridge  (Task 4.6)
//
// Plus the Evaluation History scaffold that hosts violation rows.
//
// Phase-2 scope-trim: GAP 7 (KPI quad) + GAP 8 (eyebrow) are MEDIUM/LOW per
// the Phase-2 HIGH-only allowlist and intentionally NOT asserted here. They
// land in Phase 3.
//
// Bridge href format is verified against the actual implementation
// (`buildViolationBridgeUrl` — `?repository=&finding_ids=`), NOT a speculative
// `policy_violation_id` shape: that field does not exist anywhere in the
// codebase (grep returned 0 hits at write time).

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { renderToString } from 'react-dom/server';
import type React from 'react';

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

describe('/policies end-to-end render (dev fixture path) — Phase 2 HIGH gaps', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  beforeAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
  });
  afterAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
  });

  it('renders all 4 Spec §6.2 HIGH surfaces in a single SSR pass', async () => {
    const mod = await import('@/app/(dashboard)/policies/_render');
    expect(typeof mod.renderPoliciesPage).toBe('function');
    const ui = (await mod.renderPoliciesPage()) as React.ReactElement;
    const html = renderToString(ui);

    // GAP 1 — DriftRibbon. The component prints "Policy changed on <repo>"
    // (see policy-drift-ribbon.client.tsx). Case-insensitive match guards
    // against future copy tweaks (e.g. capitalization change to "policy").
    expect(html).toMatch(/policy[^<]*changed/i);

    // GAP 2 — ScopeMatrixCard. The card title is literally "Scope coverage";
    // we match the word "scope" case-insensitive to stay robust.
    expect(html).toMatch(/scope/i);

    // GAP 3 — PolicySourcePanel. The collapsed trigger label is
    // "Active policy" (see policy-source-panel.client.tsx:31).
    expect(html).toContain('Active policy');

    // GAP 4 — ViolationToFindingsBridge. With finding_ids present the label
    // reads "View N findings" (see violation-to-findings-bridge.tsx:30-32).
    expect(html).toMatch(/View\s+\d+\s+findings/);

    // Evaluation History — the host card for violation rows.
    expect(html).toContain('Evaluation History');
  });

  it('all violation-bridge links target /findings with repository + finding_ids', async () => {
    const mod = await import('@/app/(dashboard)/policies/_render');
    const ui = (await mod.renderPoliciesPage()) as React.ReactElement;
    const html = renderToString(ui);

    // ViolationToFindingsBridge emits <Link href="/findings?repository=…&finding_ids=…">
    // (see buildViolationBridgeUrl in src/lib/policies/violation-bridge-url.ts).
    // React serializes href via the standard HTML attribute; ampersands inside
    // attribute values are HTML-entity-encoded as `&amp;` by react-dom/server,
    // so the matcher accepts either raw `&` or `&amp;` between params.
    const matches = Array.from(html.matchAll(/href="\/findings\?[^"]*"/g)).map((m) => m[0]);
    expect(matches.length).toBeGreaterThanOrEqual(1);
    for (const href of matches) {
      expect(href).toMatch(/repository=/);
      expect(href).toMatch(/finding_ids=/);
    }
  });
});
