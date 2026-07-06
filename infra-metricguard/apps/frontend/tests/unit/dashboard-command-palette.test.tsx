import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push,
  }),
}));

import { CommandPalette } from '@/components/dashboard/command-palette';

const removedRepoLabels = [
  `billing-${'service'}`,
  `data-${'pipeline'}`,
  `user-${'service'}`,
  `api-${'gateway'}`,
];

const removedDeadActions = [
  `Export ${'PDF'} Report`,
  `Run ${'Deep'} Scan`,
  `MetricGuard ${'v3'}`,
];

describe('<CommandPalette /> cleaned dashboard search surface', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('opens to real dashboard/settings navigation without removed mock or dead entries', () => {
    render(<CommandPalette />);

    fireEvent.keyDown(document, { key: 'k', metaKey: true });

    expect(
      screen.getByPlaceholderText('Search dashboard pages and settings...'),
    ).toBeInTheDocument();
    expect(screen.getByText('Navigation')).toBeInTheDocument();
    expect(screen.getByText('Settings sections')).toBeInTheDocument();
    expect(screen.getByText('Findings')).toBeInTheDocument();
    expect(screen.getByText('Integrations')).toBeInTheDocument();

    // 2026-07-06 search palette cleanup directive: these entries were mock
    // or dead dashboard affordances and must not return to the header palette.
    for (const label of [...removedRepoLabels, ...removedDeadActions]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it('routes selected real entries instead of swallowing stub actions', () => {
    render(<CommandPalette />);

    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    fireEvent.click(screen.getByText('Settings'));

    expect(push).toHaveBeenCalledWith('/settings');
  });
});
