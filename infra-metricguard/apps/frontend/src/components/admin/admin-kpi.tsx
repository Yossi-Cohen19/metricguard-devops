import Link from 'next/link';
import { ArrowRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AnimatedNumeral } from './animated-numeral.client';
import { ZeroStateChip } from './zero-state-chip';

export interface AdminKPIProps {
  title: string;
  value: string | number;
  icon?: LucideIcon;
  variant?: 'default' | 'danger' | 'warning' | 'success';
  subtext?: string;
  href?: string;
  animatedNumeric?: { value: number; prefix?: string };
  zeroState?: { label: string };
  className?: string;
}

const valueStyles: Record<string, string> = {
  default: 'text-foreground',
  danger: 'text-severity-critical',
  warning: 'text-severity-medium',
  success: 'text-severity-resolved',
};

const iconStyles: Record<string, string> = {
  default: 'text-muted-foreground',
  danger: 'text-severity-critical',
  warning: 'text-severity-medium',
  success: 'text-severity-resolved',
};

/**
 * AdminKPI — editorial-scale (48-56px) KPI card for the /admin Super Admin
 * surface. Adds four behaviours beyond the generic <KPI/>:
 *   - admin-kpi-numeral utility (Bold-Editorial Spec 1 §3)
 *   - optional <AnimatedNumeral/> count-up via `animatedNumeric`
 *   - zero-state empathy via `zeroState` (greys + chip when value === 0)
 *   - optional drill-down `href` (renders as next/link with chevron)
 */
export function AdminKPI({
  title,
  value,
  icon: Icon,
  variant = 'default',
  subtext,
  href,
  animatedNumeric,
  zeroState,
  className,
}: AdminKPIProps) {
  const isZero = String(value) === '0' || value === 0;
  const showZeroState = isZero && !!zeroState;

  const inner = (
    <>
      <div className="flex items-center justify-between pb-2">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
          {title}
        </p>
        <div className="flex items-center gap-1.5 shrink-0">
          {Icon && (
            <Icon
              aria-hidden="true"
              className={cn('h-4 w-4', iconStyles[variant])}
            />
          )}
          {href && (
            <ArrowRight
              data-testid="admin-kpi-chevron"
              aria-hidden="true"
              className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-colors"
            />
          )}
        </div>
      </div>
      <p
        data-testid="admin-kpi-value"
        className={cn(
          'admin-kpi-numeral',
          showZeroState ? 'text-muted-foreground' : valueStyles[variant],
        )}
      >
        {animatedNumeric ? (
          <AnimatedNumeral
            value={animatedNumeric.value}
            prefix={animatedNumeric.prefix ?? ''}
            durationMs={1200}
          />
        ) : (
          value
        )}
      </p>
      {showZeroState && <ZeroStateChip label={zeroState!.label} />}
      {!showZeroState && subtext && (
        <p className="text-xs font-normal text-muted-foreground mt-2 leading-snug">
          {subtext}
        </p>
      )}
    </>
  );

  if (href) {
    return (
      <Link
        data-testid="admin-kpi-link"
        href={href}
        className={cn(
          'group glass rounded-xl p-6 block transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        {inner}
      </Link>
    );
  }

  return <div className={cn('glass rounded-xl p-6', className)}>{inner}</div>;
}
