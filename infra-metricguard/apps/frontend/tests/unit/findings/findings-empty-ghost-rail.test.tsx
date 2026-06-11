import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FindingsEmptyGhostRail } from '@/components/findings/findings-empty-ghost-rail';

describe('FindingsEmptyGhostRail', () => {
  it('renders exactly 3 ghost cards above the empty-state', () => {
    render(<FindingsEmptyGhostRail />);
    expect(screen.getAllByTestId('ghost-backlog-card')).toHaveLength(3);
  });

  it('cards are aria-hidden (decorative — not announced to AT)', () => {
    render(<FindingsEmptyGhostRail />);
    const section = screen.getByTestId('findings-empty-ghost-rail');
    expect(section).toHaveAttribute('aria-hidden', 'true');
  });

  it('cards show `--$/mo · ~--m · MG-RULE-???` placeholders in mono', () => {
    render(<FindingsEmptyGhostRail />);
    const cards = screen.getAllByTestId('ghost-backlog-card');
    cards.forEach((c) => {
      expect(c.textContent).toMatch(/--/);
      expect(c.textContent).toMatch(/MG-RULE-\?\?\?/);
      expect(c.querySelector('.font-mono')).toBeTruthy();
    });
  });

  it('applies opacity wash so cards read as preview ghosts without disappearing', () => {
    render(<FindingsEmptyGhostRail />);
    const section = screen.getByTestId('findings-empty-ghost-rail');
    expect(section.className).toMatch(/opacity-\[?0?\.?60?\]?/);
  });
});
