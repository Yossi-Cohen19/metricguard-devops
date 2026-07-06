import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroDollarGlow } from '@/components/hero/hero-dollar-glow.client';

describe('<HeroDollarGlow /> populated hero impact numeral', () => {
  it('wrapper keeps the restrained impact shadow utility', () => {
    render(<HeroDollarGlow amount={8400} />);
    const wrapper = screen.getByTestId('hero-dollar-digits').parentElement;
    expect(wrapper).not.toBeNull();
    const cls = wrapper!.className;
    const style = wrapper!.getAttribute('style') ?? '';
    const hasGlow = cls.includes('mg-dollar-glow') || /text-shadow.*239.*68.*68/i.test(style);
    expect(hasGlow).toBe(true);
  });
  it('renders digits with tabular-nums and formatted amount', () => {
    render(<HeroDollarGlow amount={8400} />);
    const digits = screen.getByTestId('hero-dollar-digits');
    expect(digits).toHaveTextContent('8,400');
    expect(digits.className).toMatch(/tabular-nums/);
  });
});
