import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PolicyGateBanner } from '../policy-gate-banner';

describe('PolicyGateBanner', () => {
  it('renders BLOCKED state with the fail-on policy when shown', () => {
    render(<PolicyGateBanner shown />);
    expect(screen.getByText(/BLOCKED/)).toBeTruthy();
    expect(screen.getByText(/would FAIL CI/i)).toBeTruthy();
  });
  it('renders nothing when not shown', () => {
    const { container } = render(<PolicyGateBanner shown={false} />);
    expect(container.textContent).toBe('');
  });
});
