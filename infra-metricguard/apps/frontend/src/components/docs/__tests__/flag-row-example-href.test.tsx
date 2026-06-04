import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FlagRow } from '../flag-row';

describe('FlagRow exampleHref', () => {
  it('renders no See-in-example affordance when prop is absent', () => {
    render(<FlagRow flag='--workers'>helps text</FlagRow>);
    expect(screen.queryByRole('link', { name: /see in example/i })).toBeNull();
  });
  it('renders a jump link when exampleHref is provided', () => {
    render(<FlagRow flag='--workers' exampleHref='#ci-cd'>helper</FlagRow>);
    const link = screen.getByRole('link', { name: /see in example/i });
    expect(link).toHaveAttribute('href', '#ci-cd');
  });
});
