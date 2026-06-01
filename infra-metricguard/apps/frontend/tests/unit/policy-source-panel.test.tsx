import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PolicySourcePanel } from '@/components/dashboard/policies/policy-source-panel.client';

const BODY = `fail_on:\n  critical: 0\nnotify:\n  - "@metricguard/sre"\n`;

describe('<PolicySourcePanel />', () => {
  it('is collapsed by default and reveals body on click', async () => {
    render(<PolicySourcePanel policyBody={BODY} policyHash="a3f1b9c2" demoMode={false} />);
    expect(screen.queryByText(/fail_on:/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /active policy/i }));
    expect(screen.getByText(/fail_on:/)).toBeInTheDocument();
  });

  it('anonymizes team handles in the rendered body when demoMode=true', async () => {
    render(<PolicySourcePanel policyBody={BODY} policyHash="a3f1b9c2" demoMode={true} />);
    await userEvent.click(screen.getByRole('button', { name: /active policy/i }));
    expect(screen.queryByText(/@metricguard\/sre/)).not.toBeInTheDocument();
    expect(screen.getByText(/@org-A\/team-1/)).toBeInTheDocument();
  });

  it('renders the hash-only fallback when policyBody is missing', async () => {
    render(<PolicySourcePanel policyBody={undefined} policyHash="a3f1b9c2" demoMode={false} />);
    await userEvent.click(screen.getByRole('button', { name: /active policy/i }));
    expect(screen.getByText(/showing hash only/i)).toBeInTheDocument();
    // The 8-char hash appears both in the always-visible button header (slice(0,8))
    // and in the full-hash fallback paragraph — assert at least one match.
    expect(screen.getAllByText(/a3f1b9c2/).length).toBeGreaterThan(0);
  });
});
