// Plan 2 Inc 4 Task 4.5 — ScopeMatrixRow unit tests.
//
// Adapted from the plan literal: the matrix type exported by
// `src/lib/policies/derive-scope-matrix.ts` is named `ScopeMatrixRow` (not
// `MatrixRow`), so we alias on import to keep the plan's `MatrixRow` name in
// the test body. Likewise the matrix's third cell status is `absent` (not
// `missing`) per the derive helper's documented vocabulary. The behavioral
// contract — a cell per column, a11y label embeds scope + index + status (+
// fail message), and pass/fail cells get the --mg-ok / --mg-danger token
// classes — is preserved exactly.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScopeMatrixRow } from '@/components/dashboard/policies/scope-matrix-row.client';
import type { ScopeMatrixRow as MatrixRow } from '@/lib/policies/derive-scope-matrix';

const ROW: MatrixRow = {
  scope: 'scope:prod',
  cells: [
    { status: 'pass', evaluation_id: 'e-1' },
    { status: 'fail', message: 'critical findings exceed 0', evaluation_id: 'e-2' },
    { status: 'pass', evaluation_id: 'e-3' },
  ],
};

describe('<ScopeMatrixRow />', () => {
  it('renders one cell per matrix column with an aria-label describing the status', () => {
    render(
      <table><tbody>
        <ScopeMatrixRow row={ROW} />
      </tbody></table>,
    );
    expect(screen.getByLabelText(/scope:prod evaluation 1 of 3: pass/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/scope:prod evaluation 2 of 3: fail — critical findings exceed 0/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/scope:prod evaluation 3 of 3: pass/i)).toBeInTheDocument();
  });

  it('fail cells get the --mg-danger token class; pass cells get --mg-ok', () => {
    render(
      <table><tbody>
        <ScopeMatrixRow row={ROW} />
      </tbody></table>,
    );
    const failCell = screen.getByLabelText(/fail — critical/i);
    const passCell = screen.getByLabelText(/scope:prod evaluation 1 of 3: pass/i);
    expect(failCell.className).toMatch(/bg-\[var\(--mg-danger\)\]/);
    expect(passCell.className).toMatch(/bg-\[var\(--mg-ok\)\]/);
  });
});
