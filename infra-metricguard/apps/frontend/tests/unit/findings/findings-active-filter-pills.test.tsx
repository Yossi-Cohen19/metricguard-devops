import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FindingsActiveFilterPills } from '@/components/findings/findings-active-filter-pills.client';

describe('FindingsActiveFilterPills', () => {
  it('renders one pill per active axis value + a Has SSA toggle pill', () => {
    render(
      <FindingsActiveFilterPills
        filters={{
          severity: ['critical', 'high'], repository: ['cortex'], owner: [],
          fix_effort: [], status: [], has_ssa: true, archetype: [],
        }}
        onRemove={() => {}}
      />,
    );
    const pills = screen.getAllByTestId('filter-pill');
    // 2 severity + 1 repository + 1 has-ssa = 4
    expect(pills).toHaveLength(4);
    expect(screen.getByText('Severity: critical')).toBeInTheDocument();
    expect(screen.getByText('Severity: high')).toBeInTheDocument();
    expect(screen.getByText('Repository: cortex')).toBeInTheDocument();
    expect(screen.getByText('Has SSA trace')).toBeInTheDocument();
  });

  it('clicking the X on a pill calls onRemove(axis, value)', async () => {
    const onRemove = vi.fn();
    render(
      <FindingsActiveFilterPills
        filters={{
          severity: ['critical'], repository: [], owner: [], fix_effort: [], status: [],
          has_ssa: false, archetype: [],
        }}
        onRemove={onRemove}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /remove severity: critical/i }));
    expect(onRemove).toHaveBeenCalledWith('severity', 'critical');
  });

  it('clicking the X on Has-SSA pill calls onRemove("has_ssa", null)', async () => {
    const onRemove = vi.fn();
    render(
      <FindingsActiveFilterPills
        filters={{
          severity: [], repository: [], owner: [], fix_effort: [], status: [],
          has_ssa: true, archetype: [],
        }}
        onRemove={onRemove}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /remove has ssa trace/i }));
    expect(onRemove).toHaveBeenCalledWith('has_ssa', null);
  });

  it('renders nothing when no filters are active', () => {
    const { container } = render(
      <FindingsActiveFilterPills
        filters={{
          severity: [], repository: [], owner: [], fix_effort: [], status: [],
          has_ssa: false, archetype: [],
        }}
        onRemove={() => {}}
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
