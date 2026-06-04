import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TeamOnboardingProgress } from '@/components/dashboard/teams/team-onboarding-progress';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget pin.
describe('<TeamOnboardingProgress /> (Inc 13 Task 13.10)', () => {
  it('renders 3 default steps with a 0/3 progress counter', () => {
    render(<TeamOnboardingProgress />);
    expect(screen.getByTestId('onboarding-progress-counter').textContent).toBe('0/3');
    expect(screen.getByTestId('onboarding-step-invite')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-step-codeowners')).toBeInTheDocument();
    expect(screen.getByTestId('onboarding-step-scan')).toBeInTheDocument();
  });

  it('updates the counter as steps complete', () => {
    render(
      <TeamOnboardingProgress
        steps={[
          { id: 'invite', label: 'Invite', done: true },
          { id: 'codeowners', label: 'CODEOWNERS', done: true },
          { id: 'scan', label: 'Scan', done: false },
        ]}
      />,
    );
    expect(screen.getByTestId('onboarding-progress-counter').textContent).toBe('2/3');
  });

  it('carries the empty-state-supporting-widget testid', () => {
    render(<TeamOnboardingProgress />);
    expect(screen.getByTestId('empty-state-supporting-widget')).toBeInTheDocument();
  });
});
