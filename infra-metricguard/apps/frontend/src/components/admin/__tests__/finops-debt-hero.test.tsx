import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FinOpsDebtHero } from '../finops-debt-hero';

describe('FinOpsDebtHero — Spec 1 §5.2 cinematic-D moment', () => {
  it('renders the dollar amount with admin-hero-numeral class (64-84px Inter 900)', () => {
    render(<FinOpsDebtHero wasteUsd={49000} savedUsd={0} />);
    const numeral = screen.getByTestId('finops-debt-numeral');
    expect(numeral.className).toMatch(/admin-hero-numeral/);
    expect(numeral.textContent).toMatch(/\$49,000/);
  });

  it('applies the danger-glow shadow utility (admin-hero-danger-glow)', () => {
    render(<FinOpsDebtHero wasteUsd={49000} savedUsd={0} />);
    expect(screen.getByTestId('finops-debt-numeral').className).toMatch(/admin-hero-danger-glow/);
  });

  it('renders scanlines decorative overlay (data-scanlines)', () => {
    render(<FinOpsDebtHero wasteUsd={49000} savedUsd={0} />);
    expect(screen.getByTestId('finops-debt-scanlines')).toBeTruthy();
  });

  it('renders a complete caption (no incomplete fragments)', () => {
    render(<FinOpsDebtHero wasteUsd={49000} savedUsd={0} />);
    const caption = screen.getByTestId('finops-debt-caption').textContent || '';
    expect(caption).toMatch(/\$0 of \$49,000 resolved/);
    expect(caption).toMatch(/customer savings available/);
    expect(caption).not.toMatch(/^\$0 resolved → savings$/);
  });

  it('falls back to span-2 grid cell class for hero-strip cell', () => {
    const { container } = render(<FinOpsDebtHero wasteUsd={49000} savedUsd={0} />);
    expect(container.firstChild).toHaveProperty('className');
    expect((container.firstChild as HTMLElement).className).toMatch(/(col-span-2|sm:col-span-2|lg:col-span-2)/);
  });
});
