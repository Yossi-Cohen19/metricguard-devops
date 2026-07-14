import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeeItRunPhaseContext } from '../see-it-run-phase-context';
import { ThreeSurfacesAside } from '../three-surfaces-aside';

function renderAt(phase: number) {
  return render(
    <SeeItRunPhaseContext.Provider value={phase}>
      <ThreeSurfacesAside />
    </SeeItRunPhaseContext.Provider>,
  );
}

describe('ThreeSurfacesAside', () => {
  it('marks the local terminal active during scan phases', () => {
    renderAt(2);
    expect(screen.getByTestId('surface-local').getAttribute('data-active')).toBe('true');
  });
  it('marks the dashboard active at the final phase', () => {
    renderAt(5);
    expect(screen.getByTestId('surface-dashboard').getAttribute('data-active')).toBe('true');
  });
  it('shows the optional report boundary on the upload surface', () => {
    renderAt(5);
    const uploadSurface = screen.getByTestId('surface-upload');
    expect(uploadSurface.textContent).toContain('Optional for Credits and Enterprise');
    expect(uploadSurface.textContent).toContain('file paths');
    expect(uploadSurface.textContent).toContain('code snippets');
    expect(uploadSurface.textContent).not.toContain('never source');
  });
});
