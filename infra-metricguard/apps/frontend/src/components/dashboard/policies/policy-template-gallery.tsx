import { Card } from '@/components/ui/card';
import { ShieldCheck, Scale, Activity } from 'lucide-react';
import { cn } from '@/lib/utils';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget for
// /policies. Renders a 3-card gallery of canonical policy templates so
// new orgs land on the policies page with comparable above-the-fold
// density to /overview and /findings.
// Pure RSC.

export interface PolicyTemplate {
  id: 'finops-strict' | 'finops-balanced' | 'observability-only';
  title: string;
  description: string;
  badge: string;
  impact?: string;
  ghostMetric?: string;
}

const DEFAULT_TEMPLATES: ReadonlyArray<PolicyTemplate> = [
  {
    id: 'finops-strict',
    title: 'FinOps strict',
    badge: 'Block',
    impact: 'Blocks high-confidence waste before merge',
    ghostMetric: 'Would have blocked 18 PRs last quarter',
    description:
      'Block every new high-confidence cardinality finding > $500/mo. Recommended for cost-constrained orgs.',
  },
  {
    id: 'finops-balanced',
    title: 'FinOps balanced',
    badge: 'Recommended',
    impact: 'Warns early, blocks expensive regressions',
    ghostMetric: 'Would have blocked 7 PRs last quarter',
    description:
      'Warn on > $200/mo, block on > $2000/mo. The recommended starting point — preserves dev velocity.',
  },
  {
    id: 'observability-only',
    title: 'Observability-only',
    badge: 'Report',
    impact: 'Builds posture without CI disruption',
    ghostMetric: 'Would have surfaced 31 review notes',
    description:
      'No cost gates — report-only mode. Useful for an org getting a first read on its cardinality posture.',
  },
];

const ICON_MAP = {
  'finops-strict': ShieldCheck,
  'finops-balanced': Scale,
  'observability-only': Activity,
} as const;

export interface PolicyTemplateGalleryProps {
  templates?: ReadonlyArray<PolicyTemplate>;
}

export function PolicyTemplateGallery({
  templates = DEFAULT_TEMPLATES,
}: PolicyTemplateGalleryProps) {
  return (
    <div
      data-testid="empty-state-supporting-widget"
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      aria-label="Policy templates (empty-state gallery)"
    >
      {templates.map((t) => {
        const Icon = ICON_MAP[t.id];
        const recommended = t.badge === 'Recommended';
        const strict = t.id === 'finops-strict';
        return (
          <Card
            key={t.id}
            data-testid="policy-template-card"
            className={cn(
              "group relative flex min-h-[166px] flex-col gap-3 overflow-hidden border-border/80 bg-card/70 p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/30 hover:bg-card/90 hover:shadow-[0_18px_70px_rgba(15,23,42,0.24)]",
              recommended && "border-primary/40 border-t-2 border-t-emerald-400 bg-[radial-gradient(circle_at_top_right,hsl(var(--primary)/0.14),transparent_35%)]",
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-lg border",
                    recommended
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : strict
                      ? "border-severity-critical/25 bg-severity-critical/10 text-severity-critical"
                      : "border-border bg-muted/40 text-muted-foreground",
                  )}
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-semibold">{t.title}</h3>
              </div>
              <span
                className={cn(
                  "rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider",
                  recommended
                    ? "border-primary/30 bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground",
                )}
              >
                {t.badge}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground/80">{t.description}</p>
            <div className="mt-auto rounded-lg border border-border/70 bg-background/45 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Blast radius preview
              </p>
              <p className="mt-1 text-xs font-medium">{t.impact}</p>
              {t.ghostMetric && (
                <p className="mt-2 translate-y-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground/70 opacity-0 transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100">
                  {t.ghostMetric}
                </p>
              )}
            </div>
            <p className="text-xs font-medium text-muted-foreground" aria-disabled="true">
              Template available — apply via CLI
            </p>
          </Card>
        );
      })}
    </div>
  );
}
