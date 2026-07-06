import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SeeItRun } from '../see-it-run';

describe('SeeItRun (default-complete / no provider)', () => {
  it('renders a collapsed reveal button by default', () => {
    // No SeeItRunPhaseContext.Provider → default value = FINAL_PHASE (5),
    // but the terminal scene still stays collapsed until the user asks for it.
    render(<SeeItRun />);
    const toggle = screen.getByRole('button', {
      name: 'Click here to see the scanner in action',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('see-it-run')).not.toBeInTheDocument();
  });

  it('expands the full completed scene when the reveal button is clicked', async () => {
    render(<SeeItRun />);
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', {
      name: 'Click here to see the scanner in action',
    });
    await user.click(toggle);
    const hide = screen.getByRole('button', { name: 'Hide' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/MetricGuard Enterprise/i)).toBeTruthy();
    expect(screen.getByText('Active Engines')).toBeTruthy();
    expect(screen.getByText('File Discovery')).toBeTruthy();
    expect(screen.getByText('F')).toBeTruthy();
    expect(screen.getByText(/BLOCKED/)).toBeTruthy();
  });
  it('renders the "Representative output…" caption after expansion', async () => {
    render(<SeeItRun />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', {
      name: 'Click here to see the scanner in action',
    }));
    expect(screen.getByTestId('see-it-run-caption').textContent)
      .toMatch(/Representative output from a real open-source scan\./);
  });

  it('collapses with Hide and can expand again without remounting the control', async () => {
    render(<SeeItRun />);
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', {
      name: 'Click here to see the scanner in action',
    });

    await user.click(toggle);
    expect(toggle).toHaveTextContent('Hide');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('see-it-run')).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveTextContent('Click here to see the scanner in action');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('see-it-run')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(toggle);

    await user.click(toggle);
    expect(toggle).toHaveTextContent('Hide');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('see-it-run')).toBeInTheDocument();
  });
});
