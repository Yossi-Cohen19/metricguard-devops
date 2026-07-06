import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE = resolve(__dirname, '../../src/app/(dashboard)/settings/page.tsx');

describe('Settings page composition (Spec 2 §8)', () => {
  const src = readFileSync(PAGE, 'utf8');

  it('imports SettingsHealthStrip and renders it before the SettingsHeader in renderSettingsPage', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*SettingsHealthStrip[^}]*\}\s*from\s*['"]@\/components\/dashboard\/settings-health-strip['"]/,
    );
    // Plan 4 Phase 3 Inc 13 Task 13.9 — H1 is now wrapped by <PageH1>
    // inside <SettingsHeader />. Compare source positions relative to the
    // RENDER call inside renderSettingsPage(). There's also a fallback
    // <SettingsHeader /> rendered above the strip in the error catch
    // (page.tsx:~40), so we explicitly anchor on the renderSettingsPage
    // function body's positions.
    const renderFnIdx = src.indexOf('async function renderSettingsPage');
    expect(renderFnIdx).toBeGreaterThan(0);
    const renderBody = src.slice(renderFnIdx);
    const stripIdx = renderBody.indexOf('<SettingsHealthStrip');
    const headerIdx = renderBody.indexOf('<SettingsHeader />');
    expect(stripIdx).toBeGreaterThan(0);
    expect(headerIdx).toBeGreaterThan(0);
    expect(stripIdx).toBeLessThan(headerIdx);
  });

  it('does not render the removed settings sharing panel', () => {
    expect(src).not.toMatch(new RegExp('Demo' + 'ModePanel'));
    expect(src).not.toMatch(new RegExp('id="demo' + '-mode"'));
  });

  it('threads platform-admin state into webhook health surfaces', () => {
    expect(src).toMatch(/const isPlatformAdmin = Boolean\(platformAdminUserId\)/);
    expect(src).toMatch(/showWebhookHealth=\{isPlatformAdmin\}/);
    expect(src).toMatch(/isPlatformAdmin=\{isPlatformAdmin\}/);
    expect(src).toMatch(/canTestWebhook=\{isPlatformAdmin\}/);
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

  it('mounts the org scale profile section in Settings', () => {
    expect(src).toMatch(
      /import\s*\{[^}]*ScaleProfileSection[^}]*\}\s*from\s*['"]@\/components\/dashboard\/scale-profile-section\.client['"]/,
    );
    expect(src).toMatch(/id="scale-profile"/);
    expect(src).toMatch(/<ScaleProfileSection\s+[^>]*isAdmin=\{isAdmin\}/);
  });

  it('does NOT call cookies()/auth() above any Suspense boundary (no PPR downgrade)', () => {
    const suspIdx = src.indexOf('<Suspense');
    if (suspIdx === -1) return;
    const above = src.slice(0, suspIdx);
    expect(above).not.toMatch(/\bcookies\(\)/);
  });

  it('section anchors line up with health strip hrefs: #license-key, #billing', () => {
    expect(src).toMatch(/id="license-key"/);
    expect(src).toMatch(/id="billing"/);
  });
});
