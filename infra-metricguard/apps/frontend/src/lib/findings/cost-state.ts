export type CostState = "stated" | "withheld" | "unknown";

export interface CostLike {
  estimated_monthly_cost: number;
  cost_withheld?: boolean | null;
}

export interface CostCoverage {
  knownTotal: number;
  knownCount: number;
  withheldCount: number;
  unknownCount: number;
  totalCount: number;
}

export interface GroupedCostLike extends CostLike {
  cost_known_count?: number;
  cost_withheld_count?: number;
  cost_unknown_count?: number;
}

export interface AggregateCostCoverageInput {
  knownTotal: number;
  knownCount?: number;
  totalCount?: number;
  withheldCount?: number;
  unknownCount?: number;
}

function validCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function failUnknownAggregate(input: AggregateCostCoverageInput): CostCoverage {
  const knownTotal = Number.isFinite(input.knownTotal) ? input.knownTotal : 0;
  const reportedWithheld = validCount(input.withheldCount) ? input.withheldCount : 0;
  const reportedUnknown = validCount(input.unknownCount) ? input.unknownCount : 0;
  const reportedPopulation = validCount(input.totalCount)
    ? input.totalCount
    : validCount(input.knownCount)
      ? input.knownCount + reportedWithheld + reportedUnknown
      : 0;
  const totalCount = Math.max(reportedPopulation, reportedWithheld + reportedUnknown, 1);
  const withheldCount = Math.min(reportedWithheld, totalCount);
  const unknownCount = Math.max(reportedUnknown, totalCount - withheldCount, 1);

  return {
    knownTotal,
    knownCount: 0,
    withheldCount,
    unknownCount,
    totalCount: withheldCount + unknownCount,
  };
}

export function costState(cost: CostLike): CostState {
  if (cost.cost_withheld === true) return "withheld";
  if (cost.cost_withheld === false && Number.isFinite(cost.estimated_monthly_cost)) {
    return "stated";
  }
  return "unknown";
}

export function summarizeCostCoverage(costs: ReadonlyArray<CostLike>): CostCoverage {
  return costs.reduce<CostCoverage>((coverage, cost) => {
    const state = costState(cost);
    coverage.totalCount += 1;
    if (state === "stated") {
      coverage.knownCount += 1;
      coverage.knownTotal += cost.estimated_monthly_cost;
    } else if (state === "withheld") {
      coverage.withheldCount += 1;
    } else {
      coverage.unknownCount += 1;
    }
    return coverage;
  }, { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 0, totalCount: 0 });
}

export function costCoverage(cost: GroupedCostLike): CostCoverage {
  const isAggregate =
    Object.prototype.hasOwnProperty.call(cost, "cost_known_count") ||
    Object.prototype.hasOwnProperty.call(cost, "cost_withheld_count") ||
    Object.prototype.hasOwnProperty.call(cost, "cost_unknown_count");
  if (isAggregate) {
    return aggregateCostCoverage({
      knownTotal: cost.estimated_monthly_cost,
      knownCount: cost.cost_known_count,
      withheldCount: cost.cost_withheld_count,
      unknownCount: cost.cost_unknown_count,
    });
  }
  return summarizeCostCoverage([cost]);
}

export function aggregateCostCoverage(input: AggregateCostCoverageInput): CostCoverage {
  const reportedTotalCount = validCount(input.totalCount) ? input.totalCount : undefined;
  const reportedKnownCount = validCount(input.knownCount) ? input.knownCount : undefined;
  const reportedWithheldCount = validCount(input.withheldCount) ? input.withheldCount : undefined;
  const reportedUnknownCount = validCount(input.unknownCount) ? input.unknownCount : undefined;
  const knownTotalValid = Number.isFinite(input.knownTotal);

  // A zero-population bucket is a real, complete zero only when the producer
  // explicitly supplies the additive marker pair as valid zeroes. A legacy
  // payload with neither marker still fails unknown, even when its reported
  // population is zero.
  if (
    reportedTotalCount === 0 &&
    input.knownTotal === 0 &&
    (reportedKnownCount === undefined || reportedKnownCount === 0) &&
    reportedWithheldCount === 0 &&
    reportedUnknownCount === 0
  ) {
    return { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 0, totalCount: 0 };
  }

  if (
    !knownTotalValid ||
    reportedWithheldCount === undefined ||
    reportedUnknownCount === undefined
  ) {
    return failUnknownAggregate(input);
  }

  const unavailable = reportedWithheldCount + reportedUnknownCount;
  const totalCount = reportedTotalCount !== undefined
    ? reportedTotalCount
    : reportedKnownCount !== undefined
      ? reportedKnownCount + unavailable
      : undefined;

  if (
    totalCount === undefined ||
    unavailable > totalCount ||
    (reportedKnownCount !== undefined && reportedKnownCount !== totalCount - unavailable)
  ) {
    return failUnknownAggregate(input);
  }

  return {
    knownTotal: input.knownTotal,
    knownCount: totalCount - unavailable,
    withheldCount: reportedWithheldCount,
    unknownCount: reportedUnknownCount,
    totalCount,
  };
}

// Backwards-compatible name retained for the already-landed Overview callers.
export const overviewCostCoverage = aggregateCostCoverage;

export function costCoverageComplete(coverage: CostCoverage): boolean {
  return coverage.withheldCount === 0 && coverage.unknownCount === 0;
}

export function costCoverageText(formattedKnownValue: string, coverage: CostCoverage): string {
  if (costCoverageComplete(coverage)) return formattedKnownValue;
  if (coverage.knownCount === 0) {
    if (coverage.withheldCount > 0 && coverage.unknownCount === 0) {
      return "— estimate withheld";
    }
    if (coverage.withheldCount > 0 && coverage.unknownCount > 0) {
      return `— estimate unavailable · estimate withheld for ${coverage.withheldCount} finding${coverage.withheldCount === 1 ? "" : "s"}; estimate unavailable for ${coverage.unknownCount} finding${coverage.unknownCount === 1 ? "" : "s"}`;
    }
    return "— estimate unavailable";
  }
  const gaps = [
    coverage.withheldCount > 0
      ? `estimate withheld for ${coverage.withheldCount} finding${coverage.withheldCount === 1 ? "" : "s"}`
      : "",
    coverage.unknownCount > 0
      ? `estimate unavailable for ${coverage.unknownCount} finding${coverage.unknownCount === 1 ? "" : "s"}`
      : "",
  ].filter(Boolean).join("; ");
  return `${formattedKnownValue} known · ${gaps}`;
}

export function costIsStated(cost: CostLike): boolean {
  return costState(cost) === "stated";
}
