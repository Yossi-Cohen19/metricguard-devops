import { cn } from '@/lib/utils';

export interface ZeroStateChipProps {
  label: string;
  className?: string;
}

/**
 * ZeroStateChip — empathetic zero-state callout that turns "0" from a broken
 * metric into a deliberate signal. Paired with greyed numeral on <AdminKPI/>
 * when value === 0 and a `zeroState` prop is provided.
 */
export function ZeroStateChip({ label, className }: ZeroStateChipProps) {
  return (
    <span
      data-testid="zero-state-chip"
      className={cn(
        'inline-flex items-center rounded-full bg-muted/40 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground mt-2',
        className,
      )}
    >
      {label}
    </span>
  );
}
