import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StickyGroupHeader } from '../sticky-group-header';

describe('<StickyGroupHeader>', () => {
  it('renders title + description text', () => {
    render(<StickyGroupHeader title='General' description='Most-used flags.' />);
    expect(screen.getByText('General')).toBeInTheDocument();
    expect(screen.getByText('Most-used flags.')).toBeInTheDocument();
  });
  it('uses position: sticky with the header offset', () => {
    render(<StickyGroupHeader title='General' description='x' />);
    const root = screen.getByText('General').closest('div');
    expect(root?.className).toMatch(/\bsticky\b/);
    expect(root?.className).toMatch(/top-\[/);
    expect(root?.className).toMatch(/backdrop-blur/);
  });
  it('is a server component (no use-client directive)', async () => {
    const src = await import('node:fs').then((m) =>
      m.readFileSync(
        new URL('../sticky-group-header.tsx', import.meta.url),
        'utf8',
      ),
    );
    expect(src.startsWith("'use client'")).toBe(false);
    expect(src.startsWith('"use client"')).toBe(false);
  });
});
