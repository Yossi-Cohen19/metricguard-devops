// Plan 2 Inc 4 Task 4.6 — ViolationToFindingsBridge unit tests.
//
// Verbatim from the plan. Bridge is an RSC component; the test only
// renders/asserts DOM and never touches client APIs.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ViolationToFindingsBridge } from '@/components/dashboard/policies/violation-to-findings-bridge';

describe('<ViolationToFindingsBridge />', () => {
  it('renders "View N findings →" with the ID-precise href when finding_ids are present', () => {
    render(
      <ViolationToFindingsBridge
        repository="edge-router"
        violation={{ rule: 'fail_on.critical', message: 'x', finding_ids: ['f-1', 'f-2', 'f-3'] }}
      />,
    );
    const a = screen.getByRole('link', { name: /view 3 findings/i });
    expect(a).toHaveAttribute('href', '/findings?repository=edge-router&finding_ids=f-1%2Cf-2%2Cf-3');
  });

  it('renders "View related findings →" with the repo-only href when finding_ids are missing', () => {
    render(
      <ViolationToFindingsBridge
        repository="web-frontend"
        violation={{ rule: 'fail_on.high', message: 'x' }}
      />,
    );
    const a = screen.getByRole('link', { name: /view related findings/i });
    expect(a).toHaveAttribute('href', '/findings?repository=web-frontend');
  });

  it('renders the related-findings label when too many finding_ids would breach the WAF query envelope', () => {
    render(
      <ViolationToFindingsBridge
        repository="edge-router"
        violation={{
          rule: 'fail_on.critical',
          message: 'x',
          finding_ids: Array.from(
            { length: 100 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          ),
        }}
      />,
    );
    const a = screen.getByRole('link', { name: /view related findings/i });
    expect(a).toHaveAttribute('href', '/findings?repository=edge-router');
  });
});
