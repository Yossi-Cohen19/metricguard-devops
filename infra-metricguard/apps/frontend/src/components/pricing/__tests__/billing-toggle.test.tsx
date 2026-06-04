import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BillingToggle } from '../billing-toggle.client';

describe('<BillingToggle /> (controlled API — Task 5.8)', () => {
  it('renders Monthly and Annual buttons with exact labels', () => {
    render(<BillingToggle value="monthly" onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /^Monthly$/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Annual$/ })).toBeVisible();
  });

  it('clicking Annual fires onChange("annual")', () => {
    const onChange = vi.fn();
    render(<BillingToggle value="monthly" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /^Annual$/ }));
    expect(onChange).toHaveBeenCalledWith('annual');
  });

  it('Annual aria-pressed=true when value=annual', () => {
    render(<BillingToggle value="annual" onChange={() => {}} />);
    expect(screen.getByRole('button', { name: /^Annual$/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});

// Legacy / currency tests preserved — the existing standalone page-level <BillingToggle />
// callsite uses the uncontrolled (no `value`/`onChange`) shape with the `annualSkuAvailable`
// flag. Backward-compat in the new component keeps that callsite working.
describe('<BillingToggle /> (legacy uncontrolled API)', () => {
  it('renders USD as the selected (and only enabled) currency at launch', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    const usd = screen.getByRole('button', { name: /usd/i });
    expect(usd).toHaveAttribute('aria-pressed', 'true');
  });

  it('EUR is rendered disabled with a coming-soon tooltip', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    const eur = screen.getByRole('button', { name: /eur/i });
    expect(eur).toBeDisabled();
    expect(eur).toHaveAttribute('title', expect.stringMatching(/coming soon/i));
  });

  it('Annual option is HIDDEN (not rendered) when uncontrolled + annualSkuAvailable=false', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    expect(screen.queryByRole('button', { name: /^Annual$/ })).toBeNull();
  });

  it('Annual option is rendered + clickable when uncontrolled + annualSkuAvailable=true', async () => {
    const user = userEvent.setup();
    render(<BillingToggle annualSkuAvailable={true} />);
    const annual = screen.getByRole('button', { name: /^Annual$/ });
    expect(annual).not.toBeDisabled();
    await user.click(annual);
    expect(annual).toHaveAttribute('aria-pressed', 'true');
  });
});

// Task 2.5 — Spec §5.2 last line: when no Annual SKU exists, hide the
// entire Period segmented control (kill the visible single-button Monthly stub).
describe('<BillingToggle /> — annual SKU contingency (Spec §5.2 last line)', () => {
  it('hides the Period segmented control entirely when annualSkuAvailable=false', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    expect(screen.queryByRole('group', { name: /billing period/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^monthly$/i })).toBeNull();
  });

  it('still shows Currency group (USD/EUR/GBP) when annualSkuAvailable=false', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    expect(screen.getByRole('group', { name: /currency/i })).toBeInTheDocument();
  });

  it('shows the full Monthly/Annual toggle when annualSkuAvailable=true', () => {
    render(<BillingToggle annualSkuAvailable={true} />);
    expect(screen.getByRole('group', { name: /billing period/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^monthly$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^annual$/i })).toBeInTheDocument();
  });
});
