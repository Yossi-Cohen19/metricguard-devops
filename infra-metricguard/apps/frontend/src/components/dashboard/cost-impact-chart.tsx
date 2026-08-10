"use client";

import { useId } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import type { TimelinePoint } from "@/lib/api";
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costCoverageText,
  type CostCoverage,
} from "@/lib/findings/cost-state";

interface Props {
  data?: TimelinePoint[];
}

type CostImpactPoint = Omit<TimelinePoint, "total_cost"> & {
  total_cost: number | null;
  coverage: CostCoverage;
};

function preparePoint(point: TimelinePoint): CostImpactPoint {
  const coverage = aggregateCostCoverage({
    knownTotal: point.total_cost,
    totalCount: point.open_findings,
    withheldCount: point.open_cost_withheld_count,
    unknownCount: point.open_cost_unknown_count,
  });
  return {
    ...point,
    date: /^\d{4}-\d{2}-\d{2}/.test(point.date) ? point.date.slice(5) : point.date,
    total_cost: coverage.totalCount === 0 || coverage.knownCount > 0 ? coverage.knownTotal : null,
    coverage,
  };
}

export function CostImpactChart({ data = [] }: Props) {
  const chartId = useId();
  const captionId = `${chartId}-caption`;
  const summaryId = `${chartId}-summary`;
  const disclosureId = `${chartId}-disclosure`;
  const chartData = data.map(preparePoint);
  const partialPoints = chartData.filter((point) => !costCoverageComplete(point.coverage));
  const populatedPoints = chartData.filter((point) => point.coverage.totalCount > 0);
  const allUnavailable =
    populatedPoints.length > 0 && populatedPoints.every((point) => point.coverage.knownCount === 0);
  const hasNoData = chartData.length === 0;

  return (
    <figure className="m-0">
      <figcaption id={captionId} className="sr-only">
        Known open monthly cost grouped by scan date.
      </figcaption>
      <div id={summaryId} className="sr-only">
        {chartData.length} scan-date buckets. Finding-count posture is reported separately.
      </div>
      <div
        role="img"
        aria-labelledby={captionId}
        aria-describedby={`${summaryId}${partialPoints.length > 0 ? ` ${disclosureId}` : ""}`}
        className="relative"
      >
        <ResponsiveContainer width="100%" height={280}>
          <AreaChart data={chartData}>
            <defs>
              <linearGradient id="wasteGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#ef4444" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(230, 30%, 14%)" />
            <XAxis dataKey="date" stroke="hsl(217, 20%, 52%)" fontSize={11} tickLine={false} />
            <YAxis
              stroke="hsl(217, 20%, 52%)"
              fontSize={11}
              tickLine={false}
              tickFormatter={(value) => `$${(value / 1000).toFixed(1)}k`}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "hsl(230, 60%, 7%)",
                border: "1px solid hsl(230, 30%, 14%)",
                borderRadius: "8px",
                fontSize: "12px",
                boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
              }}
              formatter={(value: number) => [
                `$${value.toLocaleString()}/mo`,
                partialPoints.length > 0 ? "Known Active Waste" : "Active Waste",
              ]}
            />
            <Legend
              verticalAlign="top"
              height={36}
              formatter={() => (
                <span style={{ color: "hsl(217, 20%, 52%)", fontSize: "11px" }}>
                  {partialPoints.length > 0 ? "Known Active Waste" : "Active Waste"}
                </span>
              )}
            />
            <Area
              type="monotone"
              dataKey="total_cost"
              connectNulls={false}
              stroke="#ef4444"
              fill="url(#wasteGrad)"
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
        {hasNoData && (
          <div
            data-testid="cost-impact-empty-state"
            data-cost-state="unavailable"
            className="pointer-events-none absolute inset-x-4 bottom-4 rounded-lg border border-border bg-card/80 px-4 py-3 text-sm backdrop-blur"
          >
            <p className="font-medium">Cost timeline data unavailable.</p>
          </div>
        )}
      </div>
      {partialPoints.length > 0 && (
        <p
          id={disclosureId}
          role="note"
          data-testid="cost-impact-partial-disclosure"
          data-cost-state={allUnavailable ? "unavailable" : "partial"}
          className="mt-2 text-xs text-muted-foreground"
        >
          {allUnavailable ? "Monthly-cost trend unavailable." : "Known monthly-cost subtotal only."}{" "}
          Buckets without a stated cost are shown as gaps.
        </p>
      )}
      <table className="sr-only">
        <caption>Known open monthly cost by scan date</caption>
        <thead>
          <tr><th>Date</th><th>Open monthly cost</th></tr>
        </thead>
        <tbody>
          {chartData.map((point) => (
            <tr key={point.date}>
              <td>{point.date}</td>
              <td>{costCoverageText(`$${point.coverage.knownTotal.toLocaleString('en-US')}`, point.coverage)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
