import React from 'react';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  TIER_FEATURES,
  TIER_GROUPS,
  TIERS,
  type TierCell,
  type TierKey,
} from '@/lib/marketing/tier-features';

const COLUMN_LABEL: Record<TierKey, string> = {
  payg: 'Pay as you go',
  enterprise: 'Enterprise',
  oss: 'Open Source CLI',
};

// Plan 4 Phase 2 Task 5.9 (GAP 7) — surface the canonical
// .severity-density-N design tokens on each tier column so the 5-stop scale
// is visibly applied alongside the tier-unlock check / dash markers. Tier
// → density mapping (richer tier == higher density swatch):
//   oss        → density-1 (lightest — free baseline)
//   payg       → density-2 (Pay-as-you-Go credits)
//   enterprise → density-4 (top paid tier; density-5 reserved for deep-danger semantic)
const TIER_DENSITY_CLASS: Record<TierKey, string> = {
  oss: 'severity-density-1',
  payg: 'severity-density-2',
  enterprise: 'severity-density-4',
};

function Cell({ value }: { value: TierCell }) {
  if (value === true) return <Check className="mx-auto h-4 w-4 text-[color:var(--mg-ok)]" aria-label="Included" />;
  if (value === false) return <Minus className="mx-auto h-4 w-4 text-muted-foreground/40" aria-label="Not included" />;
  return <span className="text-sm">{value}</span>;
}

export function FeatureMatrix() {
  return (
    <>
      {/* --- Desktop table --- */}
      <div data-testid="matrix-table-desktop" className="hidden sm:block overflow-hidden rounded-2xl border border-border">
        <table className="w-full border-collapse text-left">
          <thead className="bg-muted/40">
            <tr>
              <th scope="col" className="px-4 py-3 text-sm font-semibold">Feature</th>
              {TIERS.map((tier) => (
                <th
                  key={tier}
                  scope="col"
                  data-tier-density-class={TIER_DENSITY_CLASS[tier]}
                  className={cn(
                    'px-4 py-3 text-sm font-semibold text-center',
                    tier === 'enterprise' && 'text-[color:var(--mg-danger)]',
                  )}
                >
                  <span className="inline-flex items-center justify-center gap-1.5">
                    <span
                      aria-hidden="true"
                      data-tier-density-swatch
                      className={cn(
                        'inline-block h-1.5 w-1.5 rounded-full',
                        TIER_DENSITY_CLASS[tier],
                      )}
                    />
                    {COLUMN_LABEL[tier]}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {TIER_GROUPS.map((group) => {
              const rows = TIER_FEATURES.filter((r) => r.group === group.id);
              return (
                <React.Fragment key={group.id}>
                  <tr className="border-t border-border bg-background">
                    <td colSpan={4} className="px-4 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {group.label}
                    </td>
                  </tr>
                  {rows.map((row) => (
                    <tr key={row.id} data-testid={`matrix-row-${row.id}`} className="border-t border-border">
                      <td className="px-4 py-3 text-sm">
                        <div>{row.label}</div>
                        {row.hint && <div className="text-xs text-muted-foreground">{row.hint}</div>}
                      </td>
                      {TIERS.map((tier) => (
                        <td key={tier} className="px-4 py-3 text-center">
                          <Cell value={row.values[tier]} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* --- Mobile stacked --- */}
      <div data-testid="matrix-stacked-mobile" className="sm:hidden space-y-6">
        {TIER_GROUPS.map((group) => {
          const rows = TIER_FEATURES.filter((r) => r.group === group.id);
          return (
            <section key={group.id} aria-label={group.label} className="rounded-xl border border-border p-4">
              <h3 data-group-label={group.label} className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 before:[content:attr(data-group-label)]" />
              <ul className="space-y-3">
                {rows.map((row) => (
                  <li key={row.id} data-testid={`matrix-row-${row.id}-mobile`} className="text-sm">
                    <div className="font-medium">{row.label}</div>
                    {row.hint && <div className="text-xs text-muted-foreground">{row.hint}</div>}
                    <dl className="mt-2 grid grid-cols-3 gap-2">
                      {TIERS.map((tier) => (
                        <div key={tier} className="flex flex-col items-center rounded border border-border/60 p-2">
                          <dt className="text-[10px] uppercase tracking-wider text-muted-foreground">{COLUMN_LABEL[tier]}</dt>
                          <dd className="mt-1"><Cell value={row.values[tier]} /></dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
