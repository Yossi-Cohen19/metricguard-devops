import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { HeroAllClean } from '@/components/hero/hero-all-clean';

describe('<HeroAllClean /> (Plan 4 Phase 1 Task 6.3 — X-Ray geometry + sample preview)', () => {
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
    expect(article!.className).toMatch(/lg:grid-cols-\[3fr_2fr\]/);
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
    render(<HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />);
    expect(screen.getByText(/saved this quarter/i)).toBeInTheDocument();
    expect(screen.getByText(/\$12,400/)).toBeInTheDocument();
    expect(screen.getByText(/last scan:\s*2h ago/i)).toBeInTheDocument();
  });

  it('renders a "Preview the X-Ray" toggle button', () => {
    render(<HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />);
    expect(
      screen.getByRole('button', { name: /preview the x-ray/i }),
    ).toBeInTheDocument();
  });

  it('clicking the toggle reveals the sample X-Ray panel', () => {
    render(<HeroAllClean savedThisQuarter={12400} lastScanRelative="2h ago" />);
    expect(screen.queryByTestId('hero-sample-x-ray')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /preview the x-ray/i }));
    expect(screen.getByTestId('hero-sample-x-ray')).toBeInTheDocument();
    // Sample finding signature visible at least once
    expect(screen.getAllByText(/req\.TenantID/i).length).toBeGreaterThanOrEqual(1);
  });
});
