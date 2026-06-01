// Deterministic fixture finding used by DemoModePanel's live before/after
// preview AND as a smoke test for lib/demo-mode/anonymize.ts on every page
// render. Same input always → same output. Spec 2 §8.2(a) + §9.

export interface PreviewFixtureFinding {
  repository: string;
  label_name: string;
  estimated_monthly_cost: number;
  owner: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  rule_id: string;
  file_path: string;
  start_line: number;
}

export const PREVIEW_FIXTURE_FINDING: Readonly<PreviewFixtureFinding> = Object.freeze({
  repository: 'orders-api',
  label_name: 'user_id',
  estimated_monthly_cost: 1847,
  owner: 'payments-team',
  severity: 'critical',
  rule_id: 'MG-PY-DFA-004',
  file_path: 'services/payments/orders.py',
  start_line: 142,
});
