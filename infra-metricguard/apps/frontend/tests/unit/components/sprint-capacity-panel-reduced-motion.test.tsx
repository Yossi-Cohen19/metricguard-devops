import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SprintCapacityPanel } from '@/components/findings/sprint-capacity-panel.client';

beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

describe('<SprintCapacityPanel /> — prefers-reduced-motion', () => {
  it('fill bar carries the motion-reduce:transition-none Tailwind class', () => {
    render(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={240}
        selectedMonthlyCost={500}
        selectedIds={new Set(['a'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    const bar = screen.getByRole('progressbar', { name: /capacity used/i });
    const fill = bar.querySelector('div');
    expect(fill).not.toBeNull();
    expect(fill?.className).toMatch(/motion-reduce:transition-none/);
  });
});
