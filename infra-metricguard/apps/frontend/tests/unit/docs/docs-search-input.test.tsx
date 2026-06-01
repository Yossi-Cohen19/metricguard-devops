import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DocsSearchInput } from '@/components/docs/docs-search-input.client';

beforeAll(() => {
  // jsdom doesn't implement matchMedia — stub it so the placeholder-rotation
  // useEffect can check prefers-reduced-motion without throwing.
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DocsSearchInput', () => {
  it('renders a searchbox with "Search docs" aria-label', () => {
    render(<DocsSearchInput onOpen={() => {}} />);
    expect(screen.getByRole('searchbox', { name: /search docs/i })).toBeInTheDocument();
  });

  it('calls onOpen when the input is clicked', () => {
    const onOpen = vi.fn();
    render(<DocsSearchInput onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('searchbox'));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('calls onOpen when the input receives focus', () => {
    const onOpen = vi.fn();
    render(<DocsSearchInput onOpen={onOpen} />);
    fireEvent.focus(screen.getByRole('searchbox'));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('shows the "/" keyboard shortcut hint', () => {
    render(<DocsSearchInput onOpen={() => {}} />);
    expect(screen.getByText('/')).toBeInTheDocument();
  });

  it('calls onOpen when "/" is pressed on the document with no focused input', () => {
    const onOpen = vi.fn();
    render(<DocsSearchInput onOpen={onOpen} />);
    // Ensure no input/textarea is the active element
    (document.activeElement as HTMLElement | null)?.blur?.();
    fireEvent.keyDown(document, { key: '/' });
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('does NOT call onOpen when "/" is pressed while an input is focused', () => {
    const onOpen = vi.fn();
    const { container } = render(
      <>
        <DocsSearchInput onOpen={onOpen} />
        <input data-testid="other-input" />
      </>,
    );
    const other = container.querySelector('[data-testid="other-input"]') as HTMLInputElement;
    other.focus();
    // Fire on the focused element directly — the component's listener checks document.activeElement.
    fireEvent.keyDown(other, { key: '/' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('is readOnly (search modal handles all typing)', () => {
    render(<DocsSearchInput onOpen={() => {}} />);
    expect(screen.getByRole('searchbox')).toHaveAttribute('readonly');
  });
});
