import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { BuildVsBuy } from '../build-vs-buy';
import { ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

describe('<BuildVsBuy />', () => {
  it('renders 3 columns: Roll your own / Single-vendor SCA / MetricGuard Enterprise', () => {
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

  it('MetricGuard column shows ENTERPRISE_MONTHLY_USD and danger-border framing', () => {
    render(<BuildVsBuy />);
    const mg = screen.getByTestId('build-col-mg');
    expect(within(mg).getByText(new RegExp(`\\$${ENTERPRISE_MONTHLY_USD}/mo`))).toBeInTheDocument();
    expect(mg.className).toMatch(/border-\[color:var\(--mg-danger\)\]/);
  });

  it('section heading reads "Build vs Buy"', () => {
    render(<BuildVsBuy />);
    expect(screen.getByRole('heading', { name: /build vs buy/i })).toBeInTheDocument();
  });
});
