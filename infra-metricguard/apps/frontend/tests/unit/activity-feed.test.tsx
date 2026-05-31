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
});
afterEach(() => { vi.unstubAllGlobals(); });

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
});
