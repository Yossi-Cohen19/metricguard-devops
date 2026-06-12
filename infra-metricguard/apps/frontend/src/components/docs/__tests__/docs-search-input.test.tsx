import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { DocsSearchInput } from '@/components/docs/docs-search-input.client';

vi.mock('@/lib/marketing/analytics', () => ({
  emitMarketingEvent: vi.fn(),
}));

describe('<DocsSearchInput /> shortcut affordance', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it('renders both slash focus and Cmd+K search badges in the hero input', () => {
    render(<DocsSearchInput onOpen={vi.fn()} />);

    expect(screen.getByRole('searchbox', { name: /search docs/i })).toBeInTheDocument();
    expect(screen.getByText('/')).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
  });
});
