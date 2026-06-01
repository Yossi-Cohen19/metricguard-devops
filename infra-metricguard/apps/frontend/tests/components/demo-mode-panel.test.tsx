import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DemoModePanel } from '@/components/dashboard/demo-mode-panel.client';

describe('<DemoModePanel />', () => {
  it('renders Demo Mode label and a Switch', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    // Heading scoped — "Demo Mode view" subhead inside the preview panes
    // also matches /Demo Mode/i, so we target the section heading specifically.
    expect(screen.getByRole('heading', { name: /Demo Mode/i })).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeInTheDocument();
  });

  it('shows BEFORE pane with real fixture repo `orders-api`', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    expect(screen.getByTestId('demo-preview-before')).toHaveTextContent('orders-api');
    expect(screen.getByTestId('demo-preview-before')).toHaveTextContent('payments-team');
    expect(screen.getByTestId('demo-preview-before')).toHaveTextContent('$1,847');
  });

  it('shows AFTER pane produced by real anonymize() (no `orders-api`, no `payments-team`)', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    const after = screen.getByTestId('demo-preview-after').textContent ?? '';
    expect(after).not.toContain('orders-api');
    expect(after).not.toContain('payments-team');
    expect(after).toMatch(/repo-[A-Z]|repo-\d/);
  });

  it('lists "What gets anonymized" + "What does NOT change" checklists', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    expect(screen.getByText(/What gets anonymized/i)).toBeInTheDocument();
    expect(screen.getByText(/What does NOT change/i)).toBeInTheDocument();
  });

  it('disables Switch when isAdmin=false', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={false} />);
    expect(screen.getByRole('switch')).toBeDisabled();
  });

  it('reflects initialDemoMode in the Switch', () => {
    render(<DemoModePanel initialDemoMode={true} isAdmin={true} />);
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });
});
