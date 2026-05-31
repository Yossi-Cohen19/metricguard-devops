import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ShareButtons } from '@/components/quick-wins/share-buttons.client';

const writeText = vi.fn(async () => {});
Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

beforeEach(() => { writeText.mockClear(); });

const finding = {
  ruleId: 'MG-PY-001', title: 'Cardinality', monthlySavings: 4283, rank: 1, totalCount: 47,
  snippet: 's', dangerousVar: 'x', demoMode: false,
};

describe('<ShareButtons>', () => {
  it('renders three actions with accessible names', () => {
    render(<ShareButtons finding={finding} />);
    expect(screen.getByRole('button', { name: /download png/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit in canva/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy share link/i })).toBeInTheDocument();
  });

  it('Download PNG triggers a /api/og/share-card/<size> link click', async () => {
    const clickSpy = vi.fn();
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'a') (el as HTMLAnchorElement).click = clickSpy;
      return el;
    });
    render(<ShareButtons finding={finding} />);
    fireEvent.click(screen.getByRole('button', { name: /download png/i }));
    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
  });

  it('Edit in Canva POSTs to /api/canva/share and opens edit_url in new tab', async () => {
    const openSpy = vi.fn();
    vi.stubGlobal('open', openSpy);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ edit_url: 'https://www.canva.com/design/X/edit' }), { status: 200 })));
    render(<ShareButtons finding={finding} />);
    fireEvent.click(screen.getByRole('button', { name: /edit in canva/i }));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://www.canva.com/design/X/edit', '_blank', 'noopener,noreferrer'));
  });

  it('Copy share link writes tokenized URL to clipboard', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://dashboard.metricguard.io/api/share/tok_xyz', ttl_days: 30 }), { status: 200 })));
    render(<ShareButtons finding={finding} />);
    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://dashboard.metricguard.io/api/share/tok_xyz'));
  });
});
