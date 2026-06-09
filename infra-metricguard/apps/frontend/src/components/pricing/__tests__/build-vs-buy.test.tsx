import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { BuildVsBuy } from '../build-vs-buy';
import { ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

describe('<BuildVsBuy />', () => {
  it('renders 3 columns: Roll your own / SAST or SCA platform / MetricGuard Enterprise', () => {
    render(<BuildVsBuy />);
    expect(screen.getByTestId('build-col-diy')).toBeInTheDocument();
    expect(screen.getByTestId('build-col-sca')).toBeInTheDocument();
    expect(screen.getByTestId('build-col-mg')).toBeInTheDocument();
  });

  it('DIY column anchors against ~1 day senior eng / $4,000+', () => {
    render(<BuildVsBuy />);
    const diy = screen.getByTestId('build-col-diy');
    expect(within(diy).getByText(/1 day senior eng/i)).toBeInTheDocument();
    expect(within(diy).getByText(/\$4,000/)).toBeInTheDocument();
  });

  it('SCA column eyebrow reads "SAST / SCA platform" (renamed from "Generic SCA tool")', () => {
    render(<BuildVsBuy />);
    const sca = screen.getByTestId('build-col-sca');
    expect(within(sca).getByText(/sast \/ sca platform/i)).toBeInTheDocument();
  });

  it('MetricGuard column shows ENTERPRISE_MONTHLY_USD and uses emerald (not danger) border framing', () => {
    render(<BuildVsBuy />);
    const mg = screen.getByTestId('build-col-mg');
    expect(within(mg).getByText(new RegExp(`\\$${ENTERPRISE_MONTHLY_USD}/mo`))).toBeInTheDocument();
    // 2026-06-09 — red --mg-danger reserved for cost-risk semantics elsewhere
    // on the page; the BvB MetricGuard column uses the emerald design language
    // shared with the hero / capabilities / pricing cards.
    expect(mg.className).toMatch(/border-emerald-400/);
    expect(mg.className).not.toMatch(/border-\[color:var\(--mg-danger\)\]/);
  });

  it('section heading reads "Why not build this in-house?"', () => {
    render(<BuildVsBuy />);
    expect(screen.getByRole('heading', { name: /why not build this in-house/i })).toBeInTheDocument();
  });
});
