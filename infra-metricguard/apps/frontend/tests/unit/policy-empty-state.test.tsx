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
    // 2026-06-29 bcd1e1c16 aligned the starter policy with the plural
    // `scopes:` schema used by the policy examples.
    expect(yaml).toMatch(/scopes:/);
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

// Plan 4 Phase 3 Task 9.6 — split Copy button into mobile (sm:hidden in
// CardHeader) and desktop (hidden sm:inline-flex, absolute-positioned over
// the YAML <pre>). At 375 px the desktop button was occluding the first
// YAML line; the split lets us preserve the cinematic absolute placement
// on desktop while pushing the action above the YAML on mobile.
describe('PolicyEmptyState mobile Copy-button placement', () => {
  it('renders both mobile (sm:hidden) and desktop (hidden sm:inline-flex) Copy buttons', () => {
    const { container } = render(<PolicyEmptyState />);
    const headerCopy = container.querySelector('[data-testid="copy-policy-mobile"]');
    const desktopCopy = container.querySelector('[data-testid="copy-policy-desktop"]');
    expect(headerCopy).not.toBeNull();
    expect(desktopCopy).not.toBeNull();
    expect(headerCopy!.className).toContain('sm:hidden');
    expect(desktopCopy!.className).toContain('hidden');
    expect(desktopCopy!.className).toContain('sm:inline-flex');
  });

  it('the YAML wrapper has no bare-`absolute` button child (mobile would overlap)', () => {
    const { container } = render(<PolicyEmptyState />);
    const yaml = container.querySelector('[data-testid="policy-starter-yaml"]')!;
    const wrapper = yaml.parentElement!;
    const absoluteChildren = wrapper.querySelectorAll('[class*="absolute"]');
    for (const el of Array.from(absoluteChildren)) {
      // Allow `sm:absolute` (desktop only). Reject bare `absolute`.
      const cls = el.className;
      expect(cls).toMatch(/sm:absolute/);
    }
  });
});

// Plan 4 Phase 3 Task 9.5 — YamlTriColor wired in. The CSS-only tokenizer
// adds three distinct color spans (comment / key / value) without
// reaching for shiki. Bundle stays inside the +3 KB Spec §6.2 budget.
describe('PolicyEmptyState YAML colorization (Task 9.5)', () => {
  it('renders comment / key / value tokens inside policy-starter-yaml', () => {
    const { container } = render(<PolicyEmptyState />);
    const yaml = container.querySelector('[data-testid="policy-starter-yaml"]')!;
    expect(yaml.querySelectorAll('[data-token="comment"]').length).toBeGreaterThan(0);
    expect(yaml.querySelectorAll('[data-token="key"]').length).toBeGreaterThan(0);
    expect(yaml.querySelectorAll('[data-token="value"]').length).toBeGreaterThan(0);
  });
});
