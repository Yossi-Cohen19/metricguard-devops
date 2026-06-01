import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface KPIProps extends React.HTMLAttributes<HTMLDivElement> {
  title: string;
  value: string | number;
  icon?: LucideIcon;
  variant?: "default" | "danger" | "warning" | "success";
  subtext?: string;
  footer?: React.ReactNode;
}

const valueStyles: Record<string, string> = {
  default: "text-foreground",
  danger: "text-severity-critical",
  warning: "text-severity-medium",
  success: "text-severity-resolved",
};

const iconStyles: Record<string, string> = {
  default: "text-muted-foreground",
  danger: "text-severity-critical",
  warning: "text-severity-medium",
  success: "text-severity-resolved",
};

export function KPI({ title, value, icon: Icon, variant = "default", subtext, footer, className, ...props }: KPIProps) {
  return (
    <div className={cn("glass rounded-xl p-4", className)} {...props}>
      <div className="flex items-center justify-between space-y-0 pb-1">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{title}</p>
        {Icon && <Icon aria-hidden="true" className={cn("h-4 w-4 shrink-0", iconStyles[variant])} />}
      </div>
      <p className={cn("text-2xl font-bold tabular-nums tracking-tight", valueStyles[variant])}>{value}</p>
      {subtext && <p className="text-[11px] text-muted-foreground mt-0.5">{subtext}</p>}
      {footer && <div className="text-xs mt-1">{footer}</div>}
    </div>
  );
}
