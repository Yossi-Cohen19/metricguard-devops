import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BillingToggle } from '../billing-toggle.client';

describe('<BillingToggle />', () => {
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

  it('Annual option is HIDDEN (not rendered) when annualSkuAvailable=false', () => {
    render(<BillingToggle annualSkuAvailable={false} />);
    expect(screen.queryByRole('button', { name: /annual/i })).toBeNull();
  });

  it('Annual option is rendered + clickable when annualSkuAvailable=true', async () => {
    const user = userEvent.setup();
    render(<BillingToggle annualSkuAvailable={true} />);
    const annual = screen.getByRole('button', { name: /annual/i });
    expect(annual).not.toBeDisabled();
    await user.click(annual);
    expect(annual).toHaveAttribute('aria-pressed', 'true');
  });
});
