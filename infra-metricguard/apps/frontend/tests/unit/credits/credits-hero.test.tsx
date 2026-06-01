import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CreditsHero } from '@/components/credits/credits-hero';

describe('CreditsHero (RSC)', () => {
  it('renders the available balance in tabular-nums', () => {
    render(<CreditsHero available={29} reserved={2} scans30d={14} />);
    const bal = screen.getByTestId('credits-hero-available');
    expect(bal.className).toMatch(/tabular-nums/);
    expect(bal.textContent).toContain('29');
  });

  it('renders the runway label when scans30d >= 5', () => {
    render(<CreditsHero available={20} reserved={0} scans30d={14} />);
    expect(screen.getByTestId('credits-hero-runway').textContent).toMatch(
      /~20 scans = \d+ weeks at current pace/,
    );
  });

  it('hides the runway label when scans30d < 5 (Risk #16 — under-sample)', () => {
    render(<CreditsHero available={20} reserved={0} scans30d={3} />);
    expect(screen.queryByTestId('credits-hero-runway')).toBeNull();
  });

  it('reserved chip is a button with aria-controls="reservations-drawer" when reserved > 0', () => {
    render(<CreditsHero available={29} reserved={2} scans30d={14} />);
    const chip = screen.getByRole('button', { name: /reserved/i });
    expect(chip.getAttribute('aria-controls')).toBe('reservations-drawer');
  });

  it('reserved chip is hidden when reserved === 0', () => {
    render(<CreditsHero available={29} reserved={0} scans30d={14} />);
    expect(screen.queryByRole('button', { name: /reserved/i })).toBeNull();
  });

  it('stacked bar widths reflect available/(available+reserved) ratio', () => {
    render(<CreditsHero available={30} reserved={10} scans30d={14} />);
    const bar = screen.getByTestId('credits-hero-bar-available');
    expect(bar.style.width).toBe('75%');
  });
});
