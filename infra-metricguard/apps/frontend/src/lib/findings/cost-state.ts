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
  const groupedCount =
    (cost.cost_known_count ?? 0) +
    (cost.cost_withheld_count ?? 0) +
    (cost.cost_unknown_count ?? 0);
  if (groupedCount > 0) {
    return {
      knownTotal: cost.estimated_monthly_cost,
      knownCount: cost.cost_known_count ?? 0,
      withheldCount: cost.cost_withheld_count ?? 0,
      unknownCount: cost.cost_unknown_count ?? 0,
      totalCount: groupedCount,
    };
  }
  return summarizeCostCoverage([cost]);
}

export function overviewCostCoverage(input: {
  knownTotal: number;
  totalCount: number;
  withheldCount: number;
  unknownCount: number;
}): CostCoverage {
  const unavailable = input.withheldCount + input.unknownCount;
  return {
    knownTotal: input.knownTotal,
    knownCount: Math.max(0, input.totalCount - unavailable),
    withheldCount: input.withheldCount,
    unknownCount: input.unknownCount,
    totalCount: Math.max(input.totalCount, unavailable),
  };
}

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
