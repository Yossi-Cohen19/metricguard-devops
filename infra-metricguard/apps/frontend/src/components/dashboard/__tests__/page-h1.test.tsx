import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PageH1, type PageH1Icon } from '@/components/dashboard/page-h1';

// Plan 4 Phase 3 Inc 13 Task 13.9 — every dashboard page H1 must carry a
// 16px lucide icon. The typed `icon` prop union prevents typos at compile
// time; this test pins the SVG presence + sizing + accessibility at runtime.

describe('<PageH1 /> (Inc 13 Task 13.9)', () => {
  it('renders an <h1> with a 16px lucide icon and the children text', () => {
    render(<PageH1 icon="settings">Settings</PageH1>);
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toBeInTheDocument();
    expect(h1.textContent).toContain('Settings');
    // The icon is a child <svg> with aria-hidden + 16px sizing + data-lucide
    // matching the route key.
    const svg = h1.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
    expect(svg!.getAttribute('width')).toBe('16');
    expect(svg!.getAttribute('height')).toBe('16');
    expect(svg!.getAttribute('data-lucide')).toBe('settings');
  });

  it('renders the route-keyed lucide icon for each supported page', () => {
    const icons: PageH1Icon[] = [
      'overview',
      'findings',
      'teams',
      'policies',
      'credits',
      'settings',
      'admin',
      'cost-hotspot',
    ];
    for (const icon of icons) {
      const { unmount } = render(<PageH1 icon={icon}>{icon}</PageH1>);
      const svg = screen.getByRole('heading', { level: 1 }).querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg!.getAttribute('data-lucide')).toBe(icon);
      unmount();
    }
  });

  it('honours a custom className override for pages with a bespoke type ramp', () => {
    render(
      <PageH1 icon="credits" className="text-5xl font-bold tracking-tighter">
        Credits
      </PageH1>,
    );
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.className).toContain('text-5xl');
  });
});
