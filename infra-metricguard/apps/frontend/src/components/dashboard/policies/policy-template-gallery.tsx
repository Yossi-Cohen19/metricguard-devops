import { Card } from '@/components/ui/card';
import { ShieldCheck, Scale, Activity } from 'lucide-react';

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
}

const DEFAULT_TEMPLATES: ReadonlyArray<PolicyTemplate> = [
  {
    id: 'finops-strict',
    title: 'FinOps strict',
    badge: 'Block',
    description:
      'Block every new high-confidence cardinality finding > $500/mo. Recommended for cost-constrained orgs.',
  },
  {
    id: 'finops-balanced',
    title: 'FinOps balanced',
    badge: 'Recommended',
    description:
      'Warn on > $200/mo, block on > $2000/mo. The recommended starting point — preserves dev velocity.',
  },
  {
    id: 'observability-only',
    title: 'Observability-only',
    badge: 'Report',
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
        return (
          <Card
            key={t.id}
            data-testid="policy-template-card"
            className="flex flex-col gap-2 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Icon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                <h3 className="text-sm font-semibold">{t.title}</h3>
              </div>
              <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {t.badge}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">{t.description}</p>
            <p
              className="mt-auto pt-2 text-xs font-medium text-muted-foreground"
              aria-disabled="true"
            >
              {/* Template-apply action is deliberately unwired pending the
                  Inc 14 policy-apply flow; surface as a label so the gallery
                  is informative without overpromising. */}
              Template available — apply via CLI
            </p>
          </Card>
        );
      })}
    </div>
  );
}
