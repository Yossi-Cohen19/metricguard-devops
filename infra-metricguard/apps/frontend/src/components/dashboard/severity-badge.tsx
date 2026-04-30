import { cn } from "@/lib/utils";

const severityStyles: Record<string, string> = {
  critical: "bg-severity-critical/15 text-severity-critical border-severity-critical/25",
  high:     "bg-severity-high/15 text-severity-high border-severity-high/25",
  medium:   "bg-severity-medium/15 text-severity-medium border-severity-medium/25",
  low:      "bg-severity-low/15 text-severity-low border-severity-low/25",
  info:     "bg-severity-info/15 text-severity-info border-severity-info/25",
  resolved: "bg-severity-resolved/15 text-severity-resolved border-severity-resolved/25",
};

export function SeverityBadge({ severity }: { severity: string }) {
  const normalized = severity.toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold",
        severityStyles[normalized] ?? severityStyles.info
      )}
    >
      {severity}
    </span>
  );
}

const dotStyles: Record<string, string> = {
  critical: "bg-severity-critical",
  high:     "bg-severity-high",
  medium:   "bg-severity-medium",
  low:      "bg-severity-low",
  info:     "bg-severity-info",
  resolved: "bg-severity-resolved",
};

export function SeverityDot({ severity, className }: { severity: string; className?: string }) {
  const normalized = severity.toLowerCase();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block h-2 w-2 rounded-full shrink-0",
        dotStyles[normalized] ?? dotStyles.info,
        className
      )}
    />
  );
}
