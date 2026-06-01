// Plan 2 Inc 4 Task 4.6 — PolicyEmptyState unit tests.
//
// Adapted from the plan: the literal `(_, el) => el?.textContent.includes(...)`
// matcher matches every ancestor of the INSTALL_CMD <pre> (Card,
// CardContent, body) because element.textContent rolls up all descendant
// text — `getByText` then throws "found multiple elements". Switched to
// the `content` parameter, which Testing Library populates via
// `getNodeText`: the direct-text-node concatenation of the matched element
// only. Same behavioral contract (canonical CLI invocation is rendered),
// no false positives on parent containers.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PolicyEmptyState } from '@/components/dashboard/policies/policy-empty-state.client';

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

describe('<PolicyEmptyState />', () => {
  it('renders the canonical metricguard scan --policy invocation', () => {
    render(<PolicyEmptyState />);
    expect(
      screen.getByText((content) =>
        content.includes('metricguard scan . --policy ./metricguard-policy.yml'),
      ),
    ).toBeInTheDocument();
  });

  it('renders a 12-line annotated YAML sample including fail_on, max_cost_per_pr_usd, and a scope block', () => {
    render(<PolicyEmptyState />);
    const yaml = screen.getByTestId('policy-starter-yaml').textContent ?? '';
    expect(yaml).toMatch(/fail_on:/);
    expect(yaml).toMatch(/max_cost_per_pr_usd:/);
    expect(yaml).toMatch(/scope:/);
    expect(yaml.split('\n').length).toBeGreaterThanOrEqual(12);
  });

  it('Copy starter policy button writes the YAML body to the clipboard', async () => {
    render(<PolicyEmptyState />);
    const btn = screen.getByRole('button', { name: /copy starter policy/i });
    await userEvent.click(btn);
    const writeText = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    expect(writeText).toHaveBeenCalledTimes(1);
    const written = writeText.mock.calls[0]![0] as string;
    expect(written).toMatch(/fail_on:/);
    expect(written).toMatch(/max_cost_per_pr_usd:/);
  });
});
