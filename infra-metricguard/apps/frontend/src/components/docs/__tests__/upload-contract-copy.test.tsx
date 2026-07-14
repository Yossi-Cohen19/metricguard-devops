import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/(public)/privacy/page';
import TermsPage from '@/app/(public)/terms/page';
import { ENV_VARS, SCAN_FLAG_GROUPS } from '@/app/(public)/docs/_data/scan-flags';

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

function envPurpose(name: string): string {
  const entry = ENV_VARS.find((item) => item.name === name);
  expect(entry).toBeDefined();
  return entry?.purpose ?? '';
}

function scanFlagHelp(name: string): string {
  const entry = SCAN_FLAG_GROUPS.flatMap((group) => group.flags).find(
    (item) => item.flag === name,
  );
  expect(entry).toBeDefined();
  return entry?.help ?? '';
}

describe('upload contract copy', () => {
  it('keeps the landing claim concise without promising that reports contain no source', () => {
    const landing = source('src/app/(public)/page.tsx');
    expect(landing).toContain('Scans stay in your environment');
    expect(landing).toContain('Dashboard reports');
    expect(landing).toContain('code snippets that explain each finding');
    expect(landing).not.toContain('No source code leaves your environment');
  });

  it('documents upload contents and removes the false environment-section claim', () => {
    const docs = source('src/app/(public)/docs/page.tsx');
    expect(docs).toContain('Before you upload');
    expect(docs).toContain('does not send your repository as a source tree');
    expect(docs).toContain('relevant code snippets');
    expect(docs).toContain('report file you provide');
    expect(docs).toContain('metricguard scan . --upload --license-key');
    expect(docs).toContain('metricguard scan . --upload --upload-required');
    expect(docs).toContain('metricguard upload report.sarif');
    expect(docs).toContain('metricguard upload --last');
    expect(docs).toMatch(/retry\s+the exact cached dashboard payload/);
    expect(docs).toMatch(/separately prepared SARIF or native MetricGuard JSON report/);
    expect(docs).toMatch(/without a scan receipt is metered\s+separately/);
    expect(docs).toContain('cannot be redeemed');
    expect(docs).toContain('instead of falling back to a new charge');
    expect(docs).not.toContain('without a valid receipt is metered separately');
    expect(docs).toContain('normally retained for 90 days');
    expect(docs).toContain('support@metricguard.io');
    expect(docs).not.toContain('Source is analyzed locally and never uploaded');
    expect(docs).not.toContain('Every integration uses read-only credentials');
  });

  it('keeps both upload controls searchable with their narrow behavior', () => {
    const required = scanFlagHelp('--upload-required');
    expect(required).toContain('Use with --upload');
    expect(required).toContain('exits with code 3');
    expect(required).toContain('usage error');

    const metadata = scanFlagHelp('--no-git-metadata');
    expect(metadata).toContain('repository URL, commit, and branch');
    expect(metadata).toContain('Finding paths, snippets, evidence, and remediation context remain');
  });

  it('explains that git and host controls are narrow and generation-time', () => {
    const repositoryRedaction = envPurpose('MG_UPLOAD_REDACT_REPO');
    expect(repositoryRedaction).toContain('upload envelope');
    expect(repositoryRedaction).toContain('does not remove file paths, code snippets, or evidence');

    const hostRedaction = envPurpose('MG_SCAN_HOST_REDACT');
    expect(hostRedaction).toContain('when MetricGuard creates the report');
    expect(hostRedaction).toContain('does not clean an existing report');

    const hostOverride = envPurpose('MG_SCAN_HOST');
    expect(hostOverride).toContain('newly generated reports');
    expect(hostOverride).toContain('opaque name');
  });

  it('states the report boundary on the Privacy page', () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/We do not upload your repository automatically/)).toBeTruthy();
    expect(screen.getByText(/code snippets surrounding a finding/)).toBeTruthy();
    expect(screen.getByText(/do not remove file paths, code snippets, evidence/)).toBeTruthy();
    expect(screen.getByText(/Credits reservation and completion requests/)).toBeTruthy();
  });

  it('states the durable credit boundary and customer responsibility in Terms', () => {
    render(<TermsPage />);
    expect(screen.getByText(/completed Credits scan uses one credit/)).toBeTruthy();
    expect(screen.getByText(/does not add another charge/)).toBeTruthy();
    expect(screen.getByText(/delivery fails, the completed scan credit remains used/)).toBeTruthy();
    expect(screen.getByText(/does not send the repository as a source tree/)).toBeTruthy();
    expect(screen.getByText(/Do not upload secrets, regulated data/)).toBeTruthy();
  });
});
