import {
  costCoverageText,
  costCoverageComplete,
  type CostCoverage,
} from "@/lib/findings/cost-state";
import { cn } from "@/lib/utils";

export function CostEstimateValue({
  formattedKnownValue,
  coverage,
  className,
  unavailableClassName,
  testId,
}: {
  formattedKnownValue: string;
  coverage: CostCoverage;
  className?: string;
  unavailableClassName?: string;
  testId?: string;
}) {
  const complete = costCoverageComplete(coverage);
  const unavailable = !complete && coverage.knownCount === 0;
  return (
    <span
      data-testid={testId}
      data-cost-state={complete ? "stated" : unavailable ? "unavailable" : "partial"}
      className={cn(className, unavailable && unavailableClassName)}
    >
      {costCoverageText(formattedKnownValue, coverage)}
    </span>
  );
}
