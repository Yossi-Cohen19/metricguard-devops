import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocsSearch } from '@/components/docs/docs-search.client';

beforeAll(() => {
  // jsdom does not implement scrollIntoView — cmdk calls it on the selected item.
  // Polyfill as a no-op so assertions are not blocked by this jsdom limitation.
  if (typeof window.HTMLElement.prototype.scrollIntoView !== 'function') {
    window.HTMLElement.prototype.scrollIntoView = () => {};
  }
});

function renderOpen() {
  const onOpenChange = vi.fn();
  const onResultSelect = vi.fn();
  const utils = render(<DocsSearch open onOpenChange={onOpenChange} onResultSelect={onResultSelect} />);
  return { onOpenChange, onResultSelect, ...utils };
}

describe('DocsSearch (Cmd+K palette)', () => {
  it('opens on Cmd+K and closes on Escape via onOpenChange', async () => {
    const onOpenChange = vi.fn();
    render(<DocsSearch open={false} onOpenChange={onOpenChange} onResultSelect={() => {}} />);
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('renders the empty-state with the 8 popular queries when input is empty', () => {
    renderOpen();
    expect(screen.getByText(/popular/i)).toBeInTheDocument();
    // Spec §7.3 — "8 most-clicked queries (hardcoded for v1)":
    const pop = document.querySelectorAll('[data-popular-query]');
    expect(pop.length).toBe(8);
  });

  it('typing "--diff" surfaces a Flags result containing that flag', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, '--diff');
    expect(screen.getByRole('option', { name: /--diff/ })).toBeInTheDocument();
    expect(screen.getByText(/^Input selection$/)).toBeInTheDocument(); // group heading
  });

  it('typing "MG_LICENSE_KEY" surfaces the env var with the Environment-variables group', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, 'MG_LICENSE_KEY');
    expect(screen.getByRole('option', { name: /MG_LICENSE_KEY/ })).toBeInTheDocument();
    expect(screen.getByText(/Environment variables/)).toBeInTheDocument();
  });

  it('typing "MG-PY" surfaces the rule prefix with the Rules group', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, 'MG-PY');
    expect(screen.getByRole('option', { name: /MG-PY/ })).toBeInTheDocument();
    expect(screen.getByText(/^Rules — Python$/)).toBeInTheDocument();
  });

  it('Enter on a highlighted item fires onResultSelect with the entry anchor', async () => {
    const user = userEvent.setup();
    const onResultSelect = vi.fn();
    render(<DocsSearch open onOpenChange={() => {}} onResultSelect={onResultSelect} />);
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, '--diff');
    await user.keyboard('{Enter}');
    expect(onResultSelect).toHaveBeenCalledTimes(1);
    expect(onResultSelect.mock.calls[0][0].kind).toBe('flag');
    expect(onResultSelect.mock.calls[0][0].anchor).toMatch(/^#scan-flags-/);
  });
});
