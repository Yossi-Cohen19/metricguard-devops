import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { DemoModePanel } from '@/components/dashboard/demo-mode-panel.client';

// Plan 4 Phase 3 Inc 13 Task 13.7 — the /settings DemoModePanel must point
// users at the canonical control surface in the header (Yossi V-or-E
// Reading B). The panel keeps its own switch as a deep-config affordance.
describe('<DemoModePanel /> header-toggle hint (Inc 13 Task 13.7)', () => {
  it('renders a hint pointing users at the top-right header toggle', () => {
    render(<DemoModePanel initialDemoMode={false} isAdmin={true} />);
    const hint = screen.getByTestId('demo-mode-panel-header-toggle-hint');
    expect(hint).toBeInTheDocument();
    expect(hint.textContent ?? '').toMatch(/Demo toggle in the top-right/i);
  });
});
