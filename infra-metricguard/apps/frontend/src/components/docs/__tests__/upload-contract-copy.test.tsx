import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/(public)/privacy/page';
import TermsPage from '@/app/(public)/terms/page';
import { ENV_VARS } from '@/app/(public)/docs/_data/scan-flags';

function source(relativePath: string): string {
  return readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

function envPurpose(name: string): string {
  const entry = ENV_VARS.find((item) => item.name === name);
  expect(entry).toBeDefined();
  return entry?.purpose ?? '';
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
    expect(docs).not.toContain('Source is analyzed locally and never uploaded');
    expect(docs).not.toContain('Every integration uses read-only credentials');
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
    expect(screen.getByText(/fails before the report is stored/)).toBeTruthy();
    expect(screen.getByText(/Once the report is stored, the credit is used/)).toBeTruthy();
    expect(screen.getByText(/does not send the repository as a source tree/)).toBeTruthy();
    expect(screen.getByText(/Do not upload secrets, regulated data/)).toBeTruthy();
  });
});
