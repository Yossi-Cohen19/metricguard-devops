import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CanvaFooterCta } from '@/components/canva/canva-footer-cta';

const deck = {
  orgName: 'acme-platform',
  dateLabel: 'May 31, 2026',
  finopsDebtMonthly: 47283,
  riskGrade: 'B' as const,
  monthOverMonthDelta: -2.4,
  topWasters: [{ rank: 1, ruleId: 'MG-PY-001', title: 'Cardinality', monthlySavings: 4283 }],
  demoMode: false,
};

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ edit_url: 'https://www.canva.com/design/DECK/edit' }), { status: 200 })));
  vi.stubGlobal('open', vi.fn());
});

describe('<CanvaFooterCta>', () => {
  it('renders the headline copy and a single primary CTA', () => {
    render(<CanvaFooterCta deck={deck} />);
    expect(screen.getByText(/export this dashboard as a canva deck/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /export deck/i })).toBeInTheDocument();
  });

  it('clicking Export Deck POSTs to /api/canva/share with kind=deck and opens edit_url', async () => {
    render(<CanvaFooterCta deck={deck} />);
    fireEvent.click(screen.getByRole('button', { name: /export deck/i }));
    await waitFor(() => expect((globalThis.open as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith('https://www.canva.com/design/DECK/edit', '_blank', 'noopener,noreferrer'));
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('/api/canva/share');
    const body = JSON.parse(call[1].body as string);
    expect(body.kind).toBe('deck');
    expect(body.deck.orgName).toBe('acme-platform');
  });
});
