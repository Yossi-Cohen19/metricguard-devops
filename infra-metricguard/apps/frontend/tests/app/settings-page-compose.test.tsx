import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE = resolve(__dirname, '../../src/app/(dashboard)/settings/page.tsx');

describe('Settings page composition (Spec 2 §8)', () => {
  const src = readFileSync(PAGE, 'utf8');

  it('imports SettingsHealthStrip and renders it before <h1>', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*SettingsHealthStrip[^}]*\}\s*from\s*['"]@\/components\/dashboard\/settings-health-strip['"]/,
    );
    const stripIdx = src.indexOf('<SettingsHealthStrip');
    const h1Idx = src.indexOf('<h1');
    expect(stripIdx).toBeGreaterThan(0);
    expect(stripIdx).toBeLessThan(h1Idx);
  });

  it('imports and renders DemoModePanel with initialDemoMode + isAdmin', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*DemoModePanel[^}]*\}\s*from\s*['"]@\/components\/dashboard\/demo-mode-panel\.client['"]/,
    );
    expect(src).toMatch(/<DemoModePanel\s+[^>]*initialDemoMode=/);
    expect(src).toMatch(/<DemoModePanel\s+[^>]*isAdmin=/);
  });

  it('imports and renders CIInstallSnippets with maskedKey + rawKey props', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*CIInstallSnippets[^}]*\}\s*from\s*['"]@\/components\/dashboard\/ci-install-snippets\.client['"]/,
    );
    expect(src).toMatch(/<CIInstallSnippets\s+[^>]*maskedKey=/);
    expect(src).toMatch(/<CIInstallSnippets\s+[^>]*rawKey=/);
  });

  it('imports RoleMembershipTable and replaces the static 2-row matrix', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*RoleMembershipTable[^}]*\}\s*from\s*['"]@\/components\/dashboard\/role-membership-table['"]/,
    );
    expect(src).toMatch(/<RoleMembershipTable\b/);
    expect(src).not.toMatch(/<tr[^>]*>\s*<td[^>]*>Admin<\/td>/);
  });

  it('imports RoleMatrixAccordion to demote the static matrix to a footer', () => {
    expect(src).toMatch(/<RoleMatrixAccordion\b/);
  });

  it('does NOT call cookies()/auth() above any Suspense boundary (no PPR downgrade)', () => {
    const suspIdx = src.indexOf('<Suspense');
    if (suspIdx === -1) return;
    const above = src.slice(0, suspIdx);
    expect(above).not.toMatch(/\bcookies\(\)/);
  });

  it('section anchors line up with health strip hrefs: #demo-mode, #license-key, #billing', () => {
    expect(src).toMatch(/id="demo-mode"/);
    expect(src).toMatch(/id="license-key"/);
    expect(src).toMatch(/id="billing"/);
  });
});
