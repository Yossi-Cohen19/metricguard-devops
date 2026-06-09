import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import { XRAY_SAMPLES, getXraySample } from '@/lib/marketing/xray-samples';

describe('HeroXrayAnnotation', () => {
  it('renders the 3 taint hops with role labels', () => {
    render(<HeroXrayAnnotation sample={XRAY_SAMPLES.go} />);
    expect(screen.getByText(/source/i)).toBeInTheDocument();
    expect(screen.getByText(/param/i)).toBeInTheDocument();
    expect(screen.getByText(/sink/i)).toBeInTheDocument();
  });

  it('renders the dollar estimate with tabular-nums', () => {
    render(<HeroXrayAnnotation sample={XRAY_SAMPLES.go} />);
    const amount = screen.getByText(/\$47,200/);
    expect(amount).toHaveClass('tabular-nums');
  });

  it('renders the rule_id', () => {
    render(<HeroXrayAnnotation sample={XRAY_SAMPLES.go} />);
    expect(screen.getByText('MG-GO-SSA-HTTP-001')).toBeInTheDocument();
  });

  it('whyRisky is collapsed by default and reveals on Why click', () => {
    render(<HeroXrayAnnotation sample={XRAY_SAMPLES.go} />);
    // Updated whyRisky for `go` opens with: "X-User-ID is an attacker-controllable, per-user header ..."
    expect(screen.queryByText(/attacker-controllable/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /why is this risky/i }));
    expect(screen.getByTestId('xray-why-risky-body')).toBeInTheDocument();
    expect(screen.getByTestId('xray-why-risky-body').textContent).toMatch(/X-User-ID/);
  });

  it('remediation is collapsed by default and reveals a +/- diff on click', () => {
    render(<HeroXrayAnnotation sample={XRAY_SAMPLES.go} />);
    expect(screen.queryByTestId('xray-remediation-body')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('xray-remediation-toggle'));
    const body = screen.getByTestId('xray-remediation-body');
    expect(body).toBeInTheDocument();
    expect(body.textContent).toMatch(/user_id/);
    expect(body.textContent).toMatch(/user_tier/);
  });

  it('renders a linear SSA pill "[SSA] source → param → sink" (Gap 9)', () => {
    const sample = getXraySample('go');
    render(<HeroXrayAnnotation sample={sample} />);
    const pill = screen.getByTestId('xray-ssa-pill');
    expect(pill).toHaveTextContent(/\[SSA\]/);
    expect(pill).toHaveTextContent(/X-User-ID/);
    expect(pill).toHaveTextContent(/→/);
    expect(pill).toHaveTextContent(/Histogram/);
  });
});
