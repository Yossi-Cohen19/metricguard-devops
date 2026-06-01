import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  emitMarketingEvent,
  MARKETING_EVENT_NAMES,
  type MarketingEventName,
} from '@/lib/marketing/analytics';

describe('marketing analytics scaffold', () => {
  let originalWindow: typeof globalThis.window | undefined;

  beforeEach(() => {
    originalWindow = globalThis.window;
  });

  afterEach(() => {
    if (originalWindow !== undefined) {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it("exposes the 13 spec'd event names", () => {
    const expected: MarketingEventName[] = [
      'hero_xray_tab_switch',
      'hero_dollar_glow_fired',
      'hero_cta_click',
      'roi_snapshot_input_change',
      'pricing_billing_toggle',
      'pricing_roi_breakeven_reached',
      'pricing_faq_open',
      'faq_audience_toggle',
      'faq_persona_cta_click',
      'faq_cross_audience_link_copy',
      'docs_search_query',
      'docs_search_cmdk_open',
      'docs_copy_button_click',
    ];
    expect([...MARKETING_EVENT_NAMES].sort()).toEqual(expected.sort());
  });

  it('emitMarketingEvent calls window.posthog.capture when available', () => {
    const capture = vi.fn();
    (globalThis as Record<string, unknown>).window = { posthog: { capture } } as unknown as Window;
    emitMarketingEvent('hero_cta_click', { variant: 'get_started' });
    expect(capture).toHaveBeenCalledWith('hero_cta_click', { variant: 'get_started' });
  });

  it('emitMarketingEvent is a no-op when window.posthog is missing', () => {
    (globalThis as Record<string, unknown>).window = {} as unknown as Window;
    expect(() => emitMarketingEvent('hero_dollar_glow_fired', {})).not.toThrow();
  });

  it('emitMarketingEvent is a no-op server-side (no window)', () => {
    delete (globalThis as Record<string, unknown>).window;
    expect(() => emitMarketingEvent('docs_search_cmdk_open', {})).not.toThrow();
  });
});
