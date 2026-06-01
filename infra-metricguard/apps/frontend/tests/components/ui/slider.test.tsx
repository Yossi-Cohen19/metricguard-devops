import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { Slider } from '@/components/ui/slider';

describe('Slider (shadcn)', () => {
  it('renders a thumb with the controlled value', () => {
    render(<Slider value={[42]} min={1} max={100} step={1} aria-label="repos" />);
    const thumb = screen.getByRole('slider', { name: /repos/i });
    expect(thumb).toHaveAttribute('aria-valuenow', '42');
  });
});
