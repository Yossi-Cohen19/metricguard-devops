import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroAllClean } from '@/components/hero/hero-all-clean';

describe('<HeroAllClean /> clean control-plane hero', () => {
  it('renders the outer container at full X-Ray geometry (w-full, min-h-[400px])', () => {
    const { container } = render(
      <HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />,
    );
    const article = container.querySelector('[data-hero-variant="all-clean"]');
    expect(article).not.toBeNull();
    expect(article!.className).toMatch(/w-full/);
    expect(article!.className).toMatch(/min-h-\[400px\]/);
  });

  it('outer container uses a two-column grid at lg breakpoints (Spec §5.6 geometry)', () => {
    const { container } = render(
      <HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />,
    );
    const article = container.querySelector('[data-hero-variant="all-clean"]');
    expect(article!.className).toMatch(/grid-cols-1/);
    expect(article!.className).toMatch(/lg:grid-cols-\[1fr_1\.08fr\]/);
  });

  it('outer container is an article tag with hero-region test id (parity with happy variant)', () => {
    const { container } = render(
      <HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />,
    );
    const article = container.querySelector('[data-hero-variant="all-clean"]');
    expect(article!.tagName).toBe('ARTICLE');
    expect(article!.getAttribute('data-testid')).toBe('hero-region');
  });

  it('renders Saved this quarter and Last scan values', () => {
    render(
      <HeroAllClean
        savedThisQuarter={12400}
        lastScanRelative="2h ago"
        totalScans={7}
        resolvedFindings={3}
        policyPassRate={0.92}
      />,
    );
    expect(screen.getByText(/saved quarter/i)).toBeInTheDocument();
    expect(screen.getByText(/\$12,400/)).toBeInTheDocument();
    expect(screen.getByText(/last scan:\s*2h ago/i)).toBeInTheDocument();
    expect(screen.getByText(/7 scans/i)).toBeInTheDocument();
    expect(screen.getByText(/92% pass/i)).toBeInTheDocument();
  });

  it('renders the clean telemetry scene instead of a sample X-Ray toggle', () => {
    render(<HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />);
    expect(screen.getByTestId('hero-clean-telemetry-scene')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /preview the x-ray/i })).toBeNull();
    expect(screen.queryByTestId('hero-sample-x-ray')).toBeNull();
  });

  it('does not present missing policy evaluations as a 0% pass rate', () => {
    render(<HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" policyPassRate={0} />);
    expect(screen.getAllByText(/not armed/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/0% pass/i)).toBeNull();
  });
});
