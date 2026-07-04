import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  classifierSignalKey,
  classifierSignalLabel,
  type ClassifierSignalKey,
} from "@/lib/findings/trace-labels";

const TONE_CLASS: Record<ClassifierSignalKey, string> = {
  TRUE_DANGER:
    "border-severity-critical/35 bg-severity-critical/10 text-red-700 dark:text-red-300",
  NEEDS_REVIEW: "border-severity-medium/35 bg-severity-medium/10 text-amber-800 dark:text-severity-medium",
  NOISE: "border-border bg-muted/40 text-muted-foreground",
  FALSE_POSITIVE: "border-border bg-muted/40 text-muted-foreground",
  CONFIRMED: "border-severity-resolved/30 bg-severity-resolved/10 text-severity-resolved",
  UNCLASSIFIED: "border-border bg-muted/35 text-muted-foreground",
  OTHER: "border-border bg-muted/35 text-muted-foreground",
};

export function FindingClassificationBadge({
  classification,
  matchedGate,
  showGate = false,
  className,
}: {
  classification?: string | null;
  matchedGate?: string | null;
  showGate?: boolean;
  className?: string;
}) {
  const key = classifierSignalKey(classification);
  const label = classifierSignalLabel(classification, showGate ? matchedGate : undefined);

  return (
    <Badge
      variant="outline"
      data-testid="finding-classification-badge"
      data-classification={key}
      className={cn(
        "whitespace-nowrap font-mono text-[11px]",
        TONE_CLASS[key],
        className,
      )}
    >
      {label}
    </Badge>
  );
}
