import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HeroDollarGlow } from '@/components/landing/hero-dollar-glow.client';

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('reduce') && value,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

beforeEach(() => {
  sessionStorage.clear();
  setReducedMotion(false);
});

describe('HeroDollarGlow', () => {
  it('renders children verbatim', () => {
    render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(screen.getByText('$47,000')).toBeInTheDocument();
  });

  it('applies the glow class on every mount (no sessionStorage gate)', () => {
    const first = render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(screen.getByText('$47,000')).toHaveClass('hero-dollar-glow-fire');
    first.unmount();
    render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(screen.getByText('$47,000')).toHaveClass('hero-dollar-glow-fire');
  });

  it('does NOT write or read mg-hero-dollar-glow-fired sessionStorage (gate removed)', () => {
    render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(sessionStorage.getItem('mg-hero-dollar-glow-fired')).toBeNull();
  });

  it('applies the glow class even when the legacy sessionStorage flag is set', () => {
    sessionStorage.setItem('mg-hero-dollar-glow-fired', '1');
    render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(screen.getByText('$47,000')).toHaveClass('hero-dollar-glow-fire');
  });

  it('does NOT apply the glow class when prefers-reduced-motion is reduce', () => {
    setReducedMotion(true);
    render(<HeroDollarGlow>$47,000</HeroDollarGlow>);
    expect(screen.getByText('$47,000')).not.toHaveClass('hero-dollar-glow-fire');
  });
});
