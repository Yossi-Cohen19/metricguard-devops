import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FaqGroup } from '@/components/faq/faq-group';
import type { FaqSubGroup } from '@/app/(public)/faq/faq-data';

const FIXTURE: FaqSubGroup = {
  id: 'fixture-group',
  title: 'Fixture group title',
  entries: [
    { id: 'q-a', q: 'Question A?', a: 'Answer A.' },
    { id: 'q-b', q: 'Question B?', a: 'Answer B.' },
  ],
};

describe('<FaqGroup>', () => {
  it('renders the group title as an h3', () => {
    render(<FaqGroup group={FIXTURE} />);
    const heading = screen.getByRole('heading', { level: 3 });
    expect(heading.textContent).toBe('Fixture group title');
  });

  it('renders every entry question text', () => {
    render(<FaqGroup group={FIXTURE} />);
    expect(screen.getByText('Question A?')).toBeDefined();
    expect(screen.getByText('Question B?')).toBeDefined();
  });

  it('attaches the group id as an anchor target via scroll-mt-24', () => {
    const { container } = render(<FaqGroup group={FIXTURE} />);
    const section = container.querySelector('section');
    expect(section?.id).toBe('fixture-group');
    expect(section?.className).toContain('scroll-mt-24');
  });

  it('sets a stable id per entry for hash anchors (Spec §6.2)', () => {
    const { container } = render(<FaqGroup group={FIXTURE} />);
    expect(container.querySelector('#q-a')).toBeTruthy();
    expect(container.querySelector('#q-b')).toBeTruthy();
  });
});
