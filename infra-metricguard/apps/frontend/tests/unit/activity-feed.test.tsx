import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityFeed } from '@/components/live/activity-feed.client';

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  readyState = 1;
  url: string;
  constructor(url: string) { this.url = url; MockEventSource.instances.push(this); }
  emit(payload: object) { this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) })); }
  close() { this.readyState = 2; }
}

beforeEach(() => {
  MockEventSource.instances = [];
  vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
  // Plan 4 Phase 3 C-6 / Task 7.5 — ActivityFeed now hard-gates the
  // EventSource behind NEXT_PUBLIC_ENABLE_SSE so the v1 console stays
  // clean while SSE backend is deferred (Spec 2 §1). These pre-existing
  // schema-guard + pulse-class tests still want the open-path behavior;
  // pin the flag to '1' to preserve their intent.
  vi.stubEnv('NEXT_PUBLIC_ENABLE_SSE', '1');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('ActivityFeed', () => {
  it('renders new finding rows with danger pulse class', () => {
    render(<ActivityFeed streamUrl="/api/ticker/stream" />);
    const es = MockEventSource.instances[0];
    act(() => es.emit({ id: '1', ts: '2026-05-31T12:00:00Z', kind: 'finding.new', actor: 'scanner', summary: 'New TD in cortex' }));
    const row = screen.getByText(/New TD in cortex/i).closest('li');
    expect(row?.className).toMatch(/mg-pulse-danger/);
  });

  it('renders resolved rows with success pulse class', () => {
    render(<ActivityFeed streamUrl="/api/ticker/stream" />);
    const es = MockEventSource.instances[0];
    act(() => es.emit({ id: '2', ts: '2026-05-31T12:01:00Z', kind: 'finding.resolved', actor: 'alice', summary: 'Fixed MG-GO-067' }));
    const row = screen.getByText(/Fixed MG-GO-067/i).closest('li');
    expect(row?.className).toMatch(/mg-pulse-success/);
  });

  // Audit batch rank=15 — schema-guard regression pin.
  it('drops frames missing required ActivityEvent fields without crashing', () => {
    render(<ActivityFeed streamUrl="/api/activity/stream" />);
    const es = MockEventSource.instances[0];
    // Pre-fix the legacy /api/ticker/stream emitted this shape and the
    // component rendered an undefined-keyed row with NaN timestamps.
    act(() => es.emit({ atRiskDollars: 12500, timestamp: Date.now() }));
    // Still on the placeholder — no row added.
    expect(screen.getByText(/Waiting for activity…/i)).toBeInTheDocument();

    // A well-formed frame after the malformed one still renders.
    act(() => es.emit({ id: '7', ts: '2026-05-31T12:05:00Z', kind: 'scan.completed', actor: 'ci', summary: 'Scan complete' }));
    expect(screen.getByText(/Scan complete/i)).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for activity…/i)).not.toBeInTheDocument();
  });

  // Audit batch rank=15 — placeholder transition smoke.
  it('transitions off "Waiting for activity…" placeholder on first valid frame', () => {
    render(<ActivityFeed streamUrl="/api/activity/stream" />);
    expect(screen.getByText(/Waiting for activity…/i)).toBeInTheDocument();
    const es = MockEventSource.instances[0];
    act(() => es.emit({ id: '99', ts: '2026-05-31T12:00:00Z', kind: 'finding.new', actor: 'scanner', summary: 'First live event' }));
    expect(screen.queryByText(/Waiting for activity…/i)).not.toBeInTheDocument();
    expect(screen.getByText(/First live event/i)).toBeInTheDocument();
  });
});
