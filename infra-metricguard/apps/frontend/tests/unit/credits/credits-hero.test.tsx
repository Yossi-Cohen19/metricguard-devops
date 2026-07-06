import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CreditsHero } from '@/components/credits/credits-hero';

describe('CreditsHero (RSC)', () => {
  it('renders the available balance in tabular-nums', () => {
    render(<CreditsHero available={29} reserved={2} />);
    const bal = screen.getByTestId('credits-hero-available');
    expect(bal.className).toMatch(/tabular-nums/);
    expect(bal.textContent).toContain('29');
  });

  it('does not render removed runway, scan velocity, or coverage cards', () => {
    render(<CreditsHero available={20} reserved={0} />);
    expect(screen.queryByTestId('credits-hero-' + 'runway')).toBeNull();
    expect(screen.queryByText(new RegExp('Runway ' + 'forecast', 'i'))).toBeNull();
    expect(screen.queryByText(new RegExp('Scan ' + 'velocity', 'i'))).toBeNull();
    expect(screen.queryByText(/^Coverage$/i)).toBeNull();
  });

  it('reserved chip is a dialog trigger when reserved > 0', () => {
    render(<CreditsHero available={29} reserved={2} />);
    const chip = screen.getByRole('button', { name: /reserved/i });
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
    expect(chip.getAttribute('aria-controls')).toBeNull();
  });

  it('reserved chip is hidden when reserved === 0', () => {
    render(<CreditsHero available={29} reserved={0} />);
    expect(screen.queryByRole('button', { name: /reserved/i })).toBeNull();
  });

  it('stacked bar widths reflect available/(available+reserved) ratio', () => {
    render(<CreditsHero available={30} reserved={10} />);
    const bar = screen.getByTestId('credits-hero-bar-available');
    expect(bar.style.width).toBe('75%');
  });
});
