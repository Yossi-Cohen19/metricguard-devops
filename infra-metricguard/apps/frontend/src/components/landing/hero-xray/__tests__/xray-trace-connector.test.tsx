import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { XrayPhaseContext } from '../xray-trace-context';
import { XrayTraceConnector } from '../xray-trace-connector';

function rect(left: number, top: number, right: number, bottom: number) {
  return {
    left, top, right, bottom,
    width: right - left, height: bottom - top,
    x: left, y: top, toJSON: () => ({}),
  };
}

function elWithRect(r: ReturnType<typeof rect>) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'getBoundingClientRect', { value: () => r });
  return el;
}

describe('XrayTraceConnector', () => {
  it('renders SVG with data-testid="xray-trace-connector" and aria-hidden when refs present', () => {
    const sourceEl = elWithRect(rect(100, 50, 200, 70));
    const sinkEl = elWithRect(rect(500, 200, 600, 220));
    const { container } = render(
      <XrayPhaseContext.Provider value="pulse_param">
        <XrayTraceConnector sourceRef={{ current: sourceEl }} sinkRef={{ current: sinkEl }} />
      </XrayPhaseContext.Provider>,
    );
    const svg = container.querySelector('[data-testid="xray-trace-connector"]');
    expect(svg).toBeTruthy();
    expect(svg!.tagName.toLowerCase()).toBe('svg');
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders null when sourceRef is missing', () => {
    const sinkEl = elWithRect(rect(500, 200, 600, 220));
    const { container } = render(
      <XrayTraceConnector sourceRef={{ current: null }} sinkRef={{ current: sinkEl }} />,
    );
    expect(container.querySelector('[data-testid="xray-trace-connector"]')).toBeNull();
  });

  it('renders null when sinkRef is missing', () => {
    const sourceEl = elWithRect(rect(100, 50, 200, 70));
    const { container } = render(
      <XrayTraceConnector sourceRef={{ current: sourceEl }} sinkRef={{ current: null }} />,
    );
    expect(container.querySelector('[data-testid="xray-trace-connector"]')).toBeNull();
  });

  it('renders null at phase=cost_counted (trace complete, hide connector)', () => {
    const sourceEl = elWithRect(rect(100, 50, 200, 70));
    const sinkEl = elWithRect(rect(500, 200, 600, 220));
    const { container } = render(
      <XrayPhaseContext.Provider value="cost_counted">
        <XrayTraceConnector sourceRef={{ current: sourceEl }} sinkRef={{ current: sinkEl }} />
      </XrayPhaseContext.Provider>,
    );
    expect(container.querySelector('[data-testid="xray-trace-connector"]')).toBeNull();
  });

  it('renders null at phase=idle (trace not yet started)', () => {
    const sourceEl = elWithRect(rect(100, 50, 200, 70));
    const sinkEl = elWithRect(rect(500, 200, 600, 220));
    const { container } = render(
      <XrayPhaseContext.Provider value="idle">
        <XrayTraceConnector sourceRef={{ current: sourceEl }} sinkRef={{ current: sinkEl }} />
      </XrayPhaseContext.Provider>,
    );
    expect(container.querySelector('[data-testid="xray-trace-connector"]')).toBeNull();
  });
});
