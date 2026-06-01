import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SprintCapacityPanel } from '@/components/findings/sprint-capacity-panel.client';

describe('<SprintCapacityPanel /> — a11y contract', () => {
  it('renders an aside landmark with an accessible name', () => {
    render(
      <SprintCapacityPanel
        selectedCount={0}
        selectedMinutes={0}
        selectedMonthlyCost={0}
        selectedIds={new Set()}
        onCreateJiraEpic={() => {}}
      />,
    );
    const aside = screen.getByRole('complementary', { name: /sprint plan capacity/i });
    expect(aside).toBeInTheDocument();
  });

  it('associates the capacity input with a visible label', () => {
    render(
      <SprintCapacityPanel
        selectedCount={0}
        selectedMinutes={0}
        selectedMonthlyCost={0}
        selectedIds={new Set()}
        onCreateJiraEpic={() => {}}
      />,
    );
    const input = screen.getByLabelText(/capacity \(hours\)/i);
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('id', 'sprint-capacity-hours');
  });

  it('Create-Jira-epic button accessible name includes the live count', () => {
    render(
      <SprintCapacityPanel
        selectedCount={7}
        selectedMinutes={60}
        selectedMonthlyCost={500}
        selectedIds={new Set(['1', '2', '3', '4', '5', '6', '7'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /create jira epic with 7 items/i })).toBeEnabled();
  });

  it('overflow warning is announced via role=alert', () => {
    render(
      <SprintCapacityPanel
        selectedCount={1}
        selectedMinutes={9999}
        selectedMonthlyCost={500}
        selectedIds={new Set(['x'])}
        onCreateJiraEpic={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/over capacity/i);
  });
});
