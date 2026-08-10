'use client';

import { useId } from 'react';
import type { ComponentProps } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costCoverageText,
  type CostCoverage,
} from '@/lib/findings/cost-state';

export type FinopsDebtPoint = {
  date: string;
  totalCost: number;
  findingCount: number;
  withheldCount?: number;
  unknownCount?: number;
};

type ChartPoint = FinopsDebtPoint & {
  active: number | null;
  coverage: CostCoverage;
};

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;
const fmtDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function preparePoint(point: FinopsDebtPoint): ChartPoint {
  const coverage = aggregateCostCoverage({
    knownTotal: point.totalCost,
    totalCount: point.findingCount,
    withheldCount: point.withheldCount,
    unknownCount: point.unknownCount,
  });
  const isEmptyBucket = coverage.totalCount === 0;
  const active = isEmptyBucket || coverage.knownCount > 0 ? coverage.knownTotal : null;
  return { ...point, active, coverage };
}

function findings(count: number): string {
  return `${count} finding${count === 1 ? '' : 's'}`;
}

export function FinopsDebtTimeline({ data }: { data: FinopsDebtPoint[] }) {
  const disclosureId = useId();
  const chartData = data.map(preparePoint);
  const partialPoints = chartData.filter((point) => !costCoverageComplete(point.coverage));
  const populatedPoints = chartData.filter((point) => point.coverage.totalCount > 0);
  const allUnavailable =
    populatedPoints.length > 0 && populatedPoints.every((point) => point.coverage.knownCount === 0);
  const withheldCount = partialPoints.reduce((sum, point) => sum + point.coverage.withheldCount, 0);
  const unknownCount = partialPoints.reduce((sum, point) => sum + point.coverage.unknownCount, 0);
  const isQuiet =
    chartData.length > 0 &&
    chartData.every((point) => costCoverageComplete(point.coverage) && point.active === 0);
  const hasNoData = chartData.length === 0;

  return (
    <figure
      className="relative h-72 w-full"
      aria-label="FinOps Debt Timeline — 30 day window"
      aria-describedby={partialPoints.length > 0 ? disclosureId : undefined}
    >
      <div
        role="img"
        aria-label="FinOps Debt Timeline area chart"
        className={isQuiet || hasNoData ? 'h-full w-full opacity-45' : 'h-full w-full'}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="mg-active-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--mg-danger))" stopOpacity={0.55} />
                <stop offset="95%" stopColor="hsl(var(--mg-danger))" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis
              dataKey="date"
              tickFormatter={fmtDay}
              tick={{ fontSize: 11 }}
              interval="preserveStartEnd"
            />
            <YAxis tickFormatter={fmtUsd} tick={{ fontSize: 11 }} width={60} />
            <Tooltip
              formatter={
                ((value: number) => [
                  fmtUsd(value),
                  partialPoints.length > 0 ? 'Known active waste' : 'Active waste',
                ]) as unknown as ComponentProps<typeof Tooltip>['formatter']
              }
              labelFormatter={fmtDay}
            />
            <Area
              type="monotone"
              dataKey="active"
              connectNulls={false}
              stroke="hsl(var(--mg-danger))"
              fill="url(#mg-active-fill)"
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {partialPoints.length > 0 && (
        <div
          id={disclosureId}
          role="note"
          data-testid="finops-debt-partial-disclosure"
          data-cost-state={allUnavailable ? 'unavailable' : 'partial'}
          className="absolute inset-x-4 bottom-4 rounded-lg border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-sm shadow-[0_18px_60px_rgba(245,158,11,0.08)] backdrop-blur"
        >
          <p className="font-medium text-amber-200">
            {allUnavailable ? 'Monthly-cost trend unavailable.' : 'Known monthly-cost subtotal only.'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Some scan-date buckets have incomplete cost coverage; buckets without a stated cost are shown as gaps.
            {withheldCount > 0 ? ` Estimate withheld for ${findings(withheldCount)}.` : ''}
            {unknownCount > 0 ? ` Estimate unavailable for ${findings(unknownCount)}.` : ''}
          </p>
        </div>
      )}
      {isQuiet && (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-4 py-3 text-sm shadow-[0_18px_60px_rgba(16,185,129,0.08)] backdrop-blur">
          <p className="font-medium text-emerald-200">Known monthly cost is $0 across these buckets.</p>
          <p className="mt-1 text-xs text-muted-foreground">Finding-count posture is reported separately.</p>
        </div>
      )}
      {hasNoData && (
        <div
          data-cost-state="unavailable"
          className="pointer-events-none absolute inset-x-4 bottom-4 rounded-lg border border-border bg-card/80 px-4 py-3 text-sm backdrop-blur"
        >
          <p className="font-medium">Cost timeline data unavailable.</p>
        </div>
      )}
      <table className="sr-only">
        <caption>Known open monthly cost grouped by scan date</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th>Open monthly cost</th>
          </tr>
        </thead>
        <tbody>
          {chartData.map((point) => (
            <tr key={point.date}>
              <td>{fmtDay(point.date)}</td>
              <td>{costCoverageText(fmtUsd(point.coverage.knownTotal), point.coverage)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
