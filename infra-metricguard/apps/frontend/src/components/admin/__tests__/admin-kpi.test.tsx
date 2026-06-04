import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AdminKPI } from '../admin-kpi';
import { Building2, TrendingUp } from 'lucide-react';

describe('AdminKPI — editorial scale (Bold-Editorial Spec 1 §3)', () => {
  it('uses admin-kpi-numeral utility (48-56px Inter 700)', () => {
    render(
      <AdminKPI title="MRR" value="$999" icon={TrendingUp} subtext="1 Enterprise" />,
    );
    const numeral = screen.getByTestId('admin-kpi-value');
    expect(numeral.className).toMatch(/admin-kpi-numeral/);
  });

  it('caption uses lighter weight differential (font-normal or font-medium, not bold)', () => {
    render(
      <AdminKPI title="MRR" value="$999" icon={TrendingUp} subtext="1 Enterprise" />,
    );
    const caption = screen.getByText('1 Enterprise');
    expect(caption.className).not.toMatch(/font-bold/);
    expect(caption.className).toMatch(/font-(normal|medium)/);
  });

  it('outer card has p-6 (50% more padding than legacy KPI p-4)', () => {
    const { container } = render(<AdminKPI title="MRR" value="$999" icon={TrendingUp} />);
    expect((container.firstChild as HTMLElement).className).toMatch(/\bp-6\b/);
  });
});

describe('AdminKPI — drill-down (GAP 9)', () => {
  it('renders an anchor with href when provided', () => {
    render(
      <AdminKPI
        title="Total Organisations"
        value="7"
        icon={Building2}
        href="/admin/orgs"
      />,
    );
    const link = screen.getByTestId('admin-kpi-link');
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe('/admin/orgs');
  });

  it('renders a drill chevron when href is set', () => {
    render(
      <AdminKPI title="Open Findings" value="11" icon={Building2} href="/findings" />,
    );
    expect(screen.getByTestId('admin-kpi-chevron')).toBeTruthy();
  });

  it('does NOT render anchor or chevron when href is undefined', () => {
    render(<AdminKPI title="ARR" value="$12k" icon={Building2} />);
    expect(screen.queryByTestId('admin-kpi-link')).toBeNull();
    expect(screen.queryByTestId('admin-kpi-chevron')).toBeNull();
  });

  it('adds hover utility class (group + hover:bg-muted) when href is set', () => {
    render(
      <AdminKPI title="Past Due" value="0" icon={Building2} href="/admin/billing" />,
    );
    const link = screen.getByTestId('admin-kpi-link');
    expect(link.className).toMatch(/group/);
    expect(link.className).toMatch(/hover:bg-muted/);
  });
});
