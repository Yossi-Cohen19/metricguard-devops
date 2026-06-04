// Plan 4 Phase 3 Inc 5 Task 5.13 (GAP 13) — Cmd+K results grouped by
// canonical category (Sections / Flags / Env Vars / Integrations / Rule
// Prefixes) with leading category icons (Linear-style).
//
// Existing per-group sub-headings (Input selection / Output / Rules —
// Python / etc.) remain — this layer adds a kind-level top header above
// the existing sub-group sections plus a small icon per result row.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { DocsSearch } from '@/components/docs/docs-search.client';

beforeAll(() => {
  if (typeof window.HTMLElement.prototype.scrollIntoView !== 'function') {
    window.HTMLElement.prototype.scrollIntoView = () => {};
  }
});

function renderOpen() {
  return render(
    <DocsSearch
      open
      onOpenChange={vi.fn()}
      onResultSelect={vi.fn()}
    />,
  );
}

describe('DocsSearch — kind-grouped results (Inc 5 Task 5.13 — GAP 13)', () => {
  it('typing "--diff" surfaces a Flags kind-header above the sub-group', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, '--diff');
    // The kind-level top header for flags must appear in the DOM.
    expect(document.querySelector('[data-testid="kind-header-flag"]')).not.toBeNull();
    // The kind-header carries the canonical "Flags" label.
    expect(screen.getAllByText('Flags').length).toBeGreaterThan(0);
  });

  it('each --diff result row shows a leading category-icon-flag', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, '--diff');
    const icon = document.querySelector('[data-testid="category-icon-flag"]');
    expect(icon).not.toBeNull();
    expect(icon?.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('typing "MG_LICENSE_KEY" surfaces the Env Vars kind-header (not the legacy "Environment variables" label)', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, 'MG_LICENSE_KEY');
    expect(document.querySelector('[data-testid="kind-header-env"]')).not.toBeNull();
    // Canonical kind label is "Env Vars" per the plan.
    expect(screen.getAllByText('Env Vars').length).toBeGreaterThan(0);
  });

  it('typing "MG-PY" surfaces the Rule Prefixes kind-header', async () => {
    const user = userEvent.setup();
    renderOpen();
    const input = screen.getByRole('combobox') as HTMLInputElement;
    await user.type(input, 'MG-PY');
    expect(document.querySelector('[data-testid="kind-header-rule"]')).not.toBeNull();
    expect(screen.getAllByText('Rule Prefixes').length).toBeGreaterThan(0);
  });
});
