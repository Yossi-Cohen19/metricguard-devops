import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export interface PageHeaderProps {
  eyebrow: string;
  title: string;
  icon: LucideIcon;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

/**
 * Plan 4 Phase 2 Task 8.1 — shared Bold-Editorial page header (RSC).
 *
 * Type ramp: eyebrow (mono/uppercase/wider/muted) → h1 (3xl/md:4xl/bold/tight
 * with inline icon h-7 w-7) → optional subtitle → optional actions slot.
 * Pure server component; no client state, no event handlers. Apply to any
 * dashboard page that needs the GAP 2 Bold-Editorial header shape.
 */
export function PageHeader({ eyebrow, title, icon: Icon, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="font-mono uppercase tracking-wider text-xs text-muted-foreground mb-2">{eyebrow}</p>
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight flex items-center gap-3">
          <Icon aria-hidden="true" className="h-7 w-7" />
          {title}
        </h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-2">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
