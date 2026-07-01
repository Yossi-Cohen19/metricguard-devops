import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, CircleDashed, Info } from 'lucide-react';

import { cn } from '@/lib/utils';

type AdminStateTone = 'empty' | 'error' | 'info' | 'loading';

export interface AdminStateProps {
  title: string;
  children?: ReactNode;
  icon?: LucideIcon;
  tone?: AdminStateTone;
  className?: string;
}

const toneStyles: Record<AdminStateTone, string> = {
  empty: 'border-dashed border-border bg-muted/20 text-muted-foreground',
  error: 'border-warning/40 bg-warning/5 text-foreground',
  info: 'border-border bg-muted/20 text-muted-foreground',
  loading: 'border-dashed border-border bg-muted/20 text-muted-foreground',
};

const iconStyles: Record<AdminStateTone, string> = {
  empty: 'text-muted-foreground',
  error: 'text-warning',
  info: 'text-muted-foreground',
  loading: 'text-muted-foreground',
};

const defaultIcons: Record<AdminStateTone, LucideIcon> = {
  empty: CircleDashed,
  error: AlertTriangle,
  info: Info,
  loading: CircleDashed,
};

export function AdminState({
  title,
  children,
  icon,
  tone = 'empty',
  className,
}: AdminStateProps) {
  const Icon = icon ?? defaultIcons[tone];
  return (
    <div
      data-testid={`admin-state-${tone}`}
      className={cn(
        'rounded-lg border px-4 py-5 text-center sm:px-6',
        toneStyles[tone],
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('mx-auto h-5 w-5', iconStyles[tone])}
      />
      <p className="mt-2 text-sm font-medium text-foreground">{title}</p>
      {children && (
        <div className="mx-auto mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
          {children}
        </div>
      )}
    </div>
  );
}
