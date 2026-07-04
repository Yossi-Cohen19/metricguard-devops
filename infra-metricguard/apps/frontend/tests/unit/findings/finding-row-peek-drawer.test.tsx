import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { FindingRowPeekDrawer } from '@/components/findings/finding-row-peek-drawer.client';

const FETCH = vi.fn();

vi.mock('@/lib/api', () => ({
  fetchFindingDetail: (_lk: string, id: string) => FETCH(id),
}));

function Wrapper({ openId }: { openId: string | null }) {
  return (
    <FindingRowPeekDrawer
      openId={openId}
      licenseKey="mg_ent_test"
      filePath="internal/billing/meter.go"
      startLine={42}
      findingId="f-1"
      onClose={() => {}}
    />
  );
}

describe('FindingRowPeekDrawer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FETCH.mockReset();
    FETCH.mockResolvedValue({
      code_before: ['a()', 'b()', 'c()', 'd()'],
      code_after:  ['a2()', 'b2()', 'c2()', 'd2()'],
      file_path: 'internal/billing/meter.go',
      start_line: 42,
    });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('renders nothing when openId is null', () => {
    const { container } = render(<Wrapper openId={null} />);
    expect(container.firstChild).toBeNull();
    expect(FETCH).not.toHaveBeenCalled();
  });

  it('renders file_path:start_line header when opened', async () => {
    render(<Wrapper openId="f-1" />);
    expect(screen.getByText('internal/billing/meter.go:42')).toBeInTheDocument();
  });

  it('fetches FindingDetail on first open and shows first 3 lines of before/after', async () => {
    render(<Wrapper openId="f-1" />);
    await act(async () => { await Promise.resolve(); });
    expect(FETCH).toHaveBeenCalledWith('f-1');
    expect(screen.getByText('a()')).toBeInTheDocument();
    expect(screen.getByText('a2()')).toBeInTheDocument();
    // 4th line must be truncated.
    expect(screen.queryByText('d()')).toBeNull();
  });

  it('shows skeleton placeholder before fetch resolves', () => {
    FETCH.mockReturnValueOnce(new Promise(() => { /* never resolves */ }));
    render(<Wrapper openId="f-1" />);
    expect(screen.getByTestId('peek-skeleton')).toBeInTheDocument();
  });

  it('renders Open remediation link to /findings/[id]', () => {
    render(<Wrapper openId="f-1" />);
    const link = screen.getByRole('link', { name: /open remediation/i });
    expect(link.getAttribute('href')).toBe('/findings/f-1');
  });

  it('renders a single current-code preview when no after snippet exists', async () => {
    FETCH.mockResolvedValueOnce({
      code_before: ['REQUESTS.labels(path=request.path).inc()', 'more()', 'tail()'],
      code_after: [],
      file_path: 'controllers/metrics.py',
      start_line: 118,
    });

    render(<Wrapper openId="f-1" />);
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByText('Current code')).toBeInTheDocument();
    expect(screen.getByText('REQUESTS.labels(path=request.path).inc()')).toBeInTheDocument();
    expect(screen.queryByText('After')).not.toBeInTheDocument();
    expect(screen.queryByText('a2()')).not.toBeInTheDocument();
  });
});
