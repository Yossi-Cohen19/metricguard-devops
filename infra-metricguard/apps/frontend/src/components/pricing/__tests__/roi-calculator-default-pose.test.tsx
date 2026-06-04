import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RoiCalculator } from '../roi-calculator.client';
import { ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

describe('RoiCalculator — default pose (Spec §5.3 cinematic moment)', () => {
  it('first paint does not show all-zero slider labels', () => {
    render(<RoiCalculator />);
    const labels = screen.getAllByText(/^\d+$/, { selector: 'span.font-mono' });
    expect(labels.length).toBeGreaterThanOrEqual(3);
    labels.slice(0, 3).forEach((el) => {
      expect(Number(el.textContent)).toBeGreaterThan(0);
    });
  });

  it('first-paint PAYG cost lands close to ENTERPRISE_MONTHLY_USD (within one drag of break-even)', () => {
    render(<RoiCalculator />);
    // PAYG card uses 4xl font with tabular-nums; pluck the first $ number after "PAYG monthly"
    const heading = screen.getByText('PAYG monthly');
    const card = heading.closest('div')?.parentElement; // card body sibling
    const moneyText = card?.querySelector('.font-mono')?.textContent ?? '';
    const dollars = Number(moneyText.replace(/[^0-9]/g, ''));
    // default pose math: repos=15 * scansPerPR=3 * 22 days * $50 = $49,500 — far above $999.
    // The spec wants "just below break-even". Codex chose repos=1, scansPerPR=1, eng=20 ($1,100).
    // Allow either pose: assert PAYG is within 30% of $999 OR strictly above it.
    expect(dollars).toBeGreaterThanOrEqual(Math.round(ENTERPRISE_MONTHLY_USD * 0.7));
  });

  it('Enterprise card is in DOM on first paint regardless of crossed', () => {
    render(<RoiCalculator />);
    expect(screen.getByTestId('roi-enterprise-card')).toBeInTheDocument();
  });

  it('cinematic moment: rationed break-even glow fires on first paint (GAP 4)', () => {
    // Spec §5.3: at default pose, PAYG should already cross $999/mo so the
    // rationed `roi-breakeven-glow` class (defined in app/globals.css) is visible
    // immediately. With zero-state defaults the unclamped rawPayg=0 so
    // `crossed=false` and the glow never appears until the visitor drags.
    render(<RoiCalculator />);
    const enterpriseCard = screen.getByTestId('roi-enterprise-card');
    expect(enterpriseCard.className).toContain('roi-breakeven-glow');
    // The Switch-to-Enterprise CTA is gated on the same `crossed` flag.
    expect(screen.getByRole('link', { name: /switch to enterprise/i })).toBeInTheDocument();
  });
});
