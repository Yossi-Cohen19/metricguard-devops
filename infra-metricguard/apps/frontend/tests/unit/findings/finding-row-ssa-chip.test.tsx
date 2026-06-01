import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FindingRowSSAChip } from '@/components/findings/finding-row-ssa-chip.client';

describe('FindingRowSSAChip', () => {
  it('renders the SSA chip when classification=TRUE_DANGER AND ssa_sink is non-empty', () => {
    render(
      <FindingRowSSAChip
        classification="TRUE_DANGER"
        ssaSink="prometheus.NewCounterVec"
        engineName="Go SSA"
      />,
    );
    const chip = screen.getByTestId('ssa-chip');
    expect(chip).toHaveTextContent('SSA');
    expect(chip.getAttribute('title')).toBe('Validated by Go SSA SSA — prometheus.NewCounterVec');
  });

  it('renders NOTHING when classification is not TRUE_DANGER', () => {
    const { container } = render(
      <FindingRowSSAChip classification="NEEDS_REVIEW" ssaSink="prometheus.NewCounterVec" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders NOTHING when ssa_sink is empty/undefined', () => {
    const { container: c1 } = render(<FindingRowSSAChip classification="TRUE_DANGER" ssaSink="" />);
    expect(c1.firstChild).toBeNull();
    const { container: c2 } = render(<FindingRowSSAChip classification="TRUE_DANGER" />);
    expect(c2.firstChild).toBeNull();
  });

  it('renders NOTHING when classification is missing', () => {
    const { container } = render(<FindingRowSSAChip ssaSink="prometheus.NewCounterVec" />);
    expect(container.firstChild).toBeNull();
  });

  it('uses --mg-danger only, never --mg-danger-glow (cinematic-D boundary)', () => {
    render(<FindingRowSSAChip classification="TRUE_DANGER" ssaSink="sink" />);
    const chip = screen.getByTestId('ssa-chip');
    const style = chip.getAttribute('style') || '';
    expect(style).toContain('--mg-danger');
    expect(style).not.toContain('--mg-danger-glow');
  });
});
