import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocsSearch } from '@/components/docs/docs-search.client';
import { DocsSearchInput } from '@/components/docs/docs-search-input.client';

const emitSpy = vi.fn();
vi.mock('@/lib/marketing/analytics', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, emitMarketingEvent: (...args: unknown[]) => emitSpy(...args) };
});

beforeAll(() => {
  // jsdom doesn't implement matchMedia — stub it so the placeholder-rotation
  // useEffect in DocsSearchInput can check prefers-reduced-motion without throwing.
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

beforeEach(() => {
  emitSpy.mockReset();
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

describe('docs analytics events (spec §9)', () => {
  it('fires docs_search_cmdk_open with trigger=shortcut when Cmd+K pressed', () => {
    render(<DocsSearch open={false} onOpenChange={() => {}} onResultSelect={() => {}} />);
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(emitSpy).toHaveBeenCalledWith('docs_search_cmdk_open', { trigger: 'shortcut' });
  });

  it('fires docs_search_cmdk_open with trigger=hero when the hero input is clicked', async () => {
    const user = userEvent.setup();
    render(<DocsSearchInput onOpen={() => {}} />);
    await user.click(screen.getByRole('searchbox', { name: /search docs/i }));
    expect(emitSpy).toHaveBeenCalledWith('docs_search_cmdk_open', { trigger: 'hero' });
  });

  it('fires docs_search_query with query + result_kind on select', async () => {
    const user = userEvent.setup();
    render(<DocsSearch open onOpenChange={() => {}} onResultSelect={() => {}} />);
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, '--diff');
    await user.keyboard('{Enter}');
    expect(emitSpy).toHaveBeenCalledWith('docs_search_query', expect.objectContaining({
      query: '--diff',
      result_kind: 'flag',
    }));
  });
});
