import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConfigYamlExplainer } from '../config-yaml-explainer';

describe('<ConfigYamlExplainer>', () => {
  it('emits a <details> wrapper per documented key (tap-to-toggle fallback)', () => {
    const { container } = render(<ConfigYamlExplainer />);
    const details = container.querySelectorAll('details');
    expect(details.length).toBeGreaterThanOrEqual(5);
  });
  it('documents the spec-§7.4 keys', () => {
    render(<ConfigYamlExplainer />);
    for (const key of ['fail_on_severity', 'monitored_functions', 'ignored_paths', 'baseline_file', 'edition']) {
      expect(screen.getAllByText(new RegExp(`\\b${key}\\b`)).length).toBeGreaterThan(0);
    }
  });
  it('hover-explainer markup uses group-hover so lg+ reveals on hover', () => {
    const { container } = render(<ConfigYamlExplainer />);
    expect(container.innerHTML).toMatch(/group-hover/);
  });
});
