import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/components/quick-wins/share-buttons.client', () => ({
  ShareButtons: () => <div data-testid="share-buttons-stub" />,
}));

import { CanvaShareDialog } from '@/components/canva/canva-share-dialog.client';

const finding = {
  ruleId: 'MG-PY-001', title: 'Cardinality', monthlySavings: 4283, rank: 1, totalCount: 47,
  snippet: 's', dangerousVar: 'x', demoMode: false,
};

describe('<CanvaShareDialog>', () => {
  it('renders all three size options as radio buttons', () => {
    render(<CanvaShareDialog open finding={finding} onOpenChange={() => {}} />);
    expect(screen.getByRole('radio', { name: /square \(1080×1080\)/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /link preview \(1200×630\)/i })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /story \(1080×1920\)/i })).toBeInTheDocument();
  });

  it('selecting a size and clicking confirm calls onConfirm with that size', () => {
    const onConfirm = vi.fn();
    render(<CanvaShareDialog open finding={finding} onOpenChange={() => {}} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole('radio', { name: /story/i }));
    fireEvent.click(screen.getByRole('button', { name: /share/i }));
    expect(onConfirm).toHaveBeenCalledWith('story');
  });

  it('square is the default selected size', () => {
    render(<CanvaShareDialog open finding={finding} onOpenChange={() => {}} />);
    expect((screen.getByRole('radio', { name: /square/i }) as HTMLInputElement).checked).toBe(true);
  });
});
