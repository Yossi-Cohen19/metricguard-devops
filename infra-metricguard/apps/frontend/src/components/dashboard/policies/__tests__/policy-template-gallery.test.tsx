import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PolicyTemplateGallery } from '@/components/dashboard/policies/policy-template-gallery';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget pin.
describe('<PolicyTemplateGallery /> (Inc 13 Task 13.10)', () => {
  it('renders the 3 canonical templates by default', () => {
    render(<PolicyTemplateGallery />);
    const cards = screen.getAllByTestId('policy-template-card');
    expect(cards).toHaveLength(3);
    expect(screen.getByText(/FinOps strict/i)).toBeInTheDocument();
    expect(screen.getByText(/FinOps balanced/i)).toBeInTheDocument();
    expect(screen.getByText(/Observability-only/i)).toBeInTheDocument();
  });

  it('carries the empty-state-supporting-widget testid', () => {
    render(<PolicyTemplateGallery />);
    expect(screen.getByTestId('empty-state-supporting-widget')).toBeInTheDocument();
  });
});
