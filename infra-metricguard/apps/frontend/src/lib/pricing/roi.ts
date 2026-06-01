/**
 * Pure ROI math for the /pricing calculator (Spec §5.3).
 * Anchors against published Datadog custom-metrics pricing ($0.05/metric/mo)
 * and the secondary $47K incident reference (illustrative, footnoted on the page).
 */
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

export const DATADOG_PER_METRIC_USD = 0.05;
export const INCIDENT_REFERENCE_USD = 47_000;
export const WORKING_DAYS_PER_MONTH = 22;

export interface RoiInputs {
  repos: number;       // 1..500
  scansPerPR: number;  // 1..20
  engineers: number;   // 1..200
}

export interface RoiResult {
  payg: number;
  enterprise: number;
  breakeven: { repos: number; scansPerPR: number };
  vsIncident: { paybackScans: number; savings: number };
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

export function computeMonthlyCost(inputs: RoiInputs): RoiResult {
  const repos = clamp(inputs.repos, 1, 500);
  const scansPerPR = clamp(inputs.scansPerPR, 1, 20);
  // engineers is not used in cost math today (PAYG is per-scan, not per-seat).
  // Kept in the signature so the slider drives the future Enterprise-eng-attribution display.
  clamp(inputs.engineers, 1, 200);

  const monthlyScans = repos * scansPerPR * WORKING_DAYS_PER_MONTH;
  const payg = monthlyScans * CREDIT_BASE_PRICE;
  const enterprise = ENTERPRISE_MONTHLY_USD;

  // Smallest (repos, scansPerPR) product where PAYG meets/exceeds Enterprise
  const breakevenProduct = Math.ceil(ENTERPRISE_MONTHLY_USD / (WORKING_DAYS_PER_MONTH * CREDIT_BASE_PRICE));
  const breakeven = { repos: breakevenProduct, scansPerPR: 1 };

  const paybackScans = Math.ceil(INCIDENT_REFERENCE_USD / CREDIT_BASE_PRICE);
  const savings = Math.max(0, INCIDENT_REFERENCE_USD - Math.min(payg, enterprise));

  return { payg, enterprise, breakeven, vsIncident: { paybackScans, savings } };
}
