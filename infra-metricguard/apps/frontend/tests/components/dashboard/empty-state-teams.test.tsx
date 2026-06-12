// Plan 4 Phase 2 Task 8.2 — EmptyStateTeams (Teams-specific teaching empty state).
//
// Contract:
//   * Three ghost impact cards rendered with data-testid
//     `ghost-podium-rank-1`, `ghost-podium-rank-2`,
//     `ghost-podium-rank-3`.
//   * A 4-line CODEOWNERS sample rendered inside a <pre> with a caption
//     beneath it.
//   * A Copy button that writes the CODEOWNERS sample to the clipboard via
//     navigator.clipboard.writeText and flips its label to "Copied" briefly.
//
// Clipboard API is unavailable in jsdom, so we install a vi.fn mock onto
// navigator.clipboard before each test (same pattern as PolicyEmptyState +
// CodeBlock tests).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { EmptyStateTeams } from '@/components/dashboard/empty-state-teams';

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});

describe('<EmptyStateTeams /> (Plan 4 Phase 2 Task 8.2)', () => {
  it('renders three ghost impact cards with operational labels', () => {
    render(<EmptyStateTeams />);
    const rank1 = screen.getByTestId('ghost-podium-rank-1');
    const rank2 = screen.getByTestId('ghost-podium-rank-2');
    const rank3 = screen.getByTestId('ghost-podium-rank-3');
    expect(rank1).toBeInTheDocument();
    expect(rank2).toBeInTheDocument();
    expect(rank3).toBeInTheDocument();
    expect(rank1.textContent).toMatch(/Tier 1 impact/);
    expect(rank2.textContent).toMatch(/Active waste/);
    expect(rank3.textContent).toMatch(/Optimized queue/);
  });

  it('renders a 4-line CODEOWNERS sample inside a <pre>', () => {
    render(<EmptyStateTeams />);
    const pre = screen.getByTestId('codeowners-sample');
    expect(pre.tagName.toLowerCase()).toBe('pre');
    const text = pre.textContent ?? '';
    const lines = text.split('\n').filter((l) => l.trim().length > 0);
    expect(lines.length).toBe(4);
    // Each line should look like a CODEOWNERS entry: "<path-pattern> @<owner>"
    for (const line of lines) {
      expect(line).toMatch(/^\S+\s+@\S+/);
    }
  });

  it('renders a caption beneath the CODEOWNERS sample', () => {
    render(<EmptyStateTeams />);
    expect(
      screen.getByText((content) =>
        /add a codeowners file/i.test(content) || /codeowners/i.test(content) && /repo/i.test(content),
      ),
    ).toBeInTheDocument();
  });

  it('Copy button writes the CODEOWNERS sample to the clipboard', async () => {
    render(<EmptyStateTeams />);
    const btn = screen.getByRole('button', { name: /copy codeowners sample/i });
    fireEvent.click(btn);
    const writeText = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const written = writeText.mock.calls[0]![0] as string;
    const lines = written.split('\n').filter((l) => l.trim().length > 0);
    expect(lines.length).toBe(4);
    expect(written).toMatch(/@/);
  });

  it('Copy button label flips to "Copied" after click', async () => {
    render(<EmptyStateTeams />);
    const btn = screen.getByRole('button', { name: /copy codeowners sample/i });
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByText(/copied/i)).toBeInTheDocument());
  });
});
