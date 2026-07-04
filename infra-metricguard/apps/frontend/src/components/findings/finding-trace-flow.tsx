import { CheckCircle2, CircleDot, Flag, Gauge, Radar } from "lucide-react";
import { cn } from "@/lib/utils";

export type FindingTraceTone = "danger" | "warning" | "info" | "success" | "neutral";

export interface FindingTraceStage {
  title: string;
  eyebrow?: string;
  body: string;
  meta?: string;
  tone?: FindingTraceTone;
}

interface FindingTraceFlowProps {
  stages: FindingTraceStage[];
  title?: string;
  verdictLabel?: string;
  costLabel?: string;
  testId?: string;
  gateTestPrefix?: string;
  density?: "compact" | "normal";
  layout?: "responsive" | "stacked";
  activeStageCount?: number;
  className?: string;
}

const toneClasses: Record<FindingTraceTone, string> = {
  danger: "border-severity-critical/35 bg-severity-critical/10 text-red-700 dark:text-severity-critical",
  warning: "border-severity-medium/35 bg-severity-medium/10 text-amber-800 dark:text-severity-medium",
  info: "border-primary/30 bg-primary/10 text-primary",
  success: "border-severity-resolved/35 bg-severity-resolved/10 text-severity-resolved",
  neutral: "border-border bg-muted/35 text-muted-foreground",
};

const icons = [Radar, CircleDot, Gauge];

export function FindingTraceFlow({
  stages,
  title,
  verdictLabel,
  costLabel,
  testId = "finding-trace-flow",
  gateTestPrefix,
  density = "normal",
  layout = "responsive",
  activeStageCount = stages.length,
  className,
}: FindingTraceFlowProps) {
  if (stages.length === 0) return null;
  const compact = density === "compact";
  const safeActive = Math.max(0, Math.min(activeStageCount, stages.length));

  return (
    <div
      data-testid={testId}
      className={cn(
        "rounded-lg border border-border/80 bg-background/55",
        compact ? "p-3" : "p-4",
        className,
      )}
    >
      {(title || verdictLabel || costLabel) && (
        <div className={cn("flex flex-wrap items-center justify-between gap-3", compact ? "mb-3" : "mb-4")}>
          {title && (
            <div className="flex items-center gap-2">
              <Flag aria-hidden="true" className="h-4 w-4 text-primary" />
              <p className={cn("font-semibold", compact ? "text-xs" : "text-sm")}>{title}</p>
            </div>
          )}
          {(verdictLabel || costLabel) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {verdictLabel && (
                <span className="rounded-full border border-severity-critical/30 bg-severity-critical/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-severity-critical">
                  {verdictLabel}
                </span>
              )}
              {costLabel && (
                <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {costLabel}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <ol
        className={cn(
          "relative grid grid-cols-1",
          compact ? "gap-2 sm:grid-cols-3" : "gap-3",
          !compact && layout === "responsive" ? "md:grid-cols-3" : "",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute left-6 right-6 top-5 hidden h-px bg-gradient-to-r from-primary/45 via-border to-border md:block",
            !compact && layout === "stacked" ? "md:hidden" : "",
          )}
        />
        {stages.map((stage, index) => {
          const lit = safeActive >= index + 1;
          const Icon = icons[index] ?? CheckCircle2;
          return (
            <li
              key={`${stage.title}:${index}`}
              data-testid={gateTestPrefix ? `${gateTestPrefix}-${index + 1}` : undefined}
              data-lit={lit ? "true" : "false"}
              className={cn(
                "relative min-w-0 rounded-lg border transition-colors",
                compact ? "p-2.5" : "p-3",
                lit
                  ? "border-primary/25 bg-card shadow-[0_10px_35px_rgba(15,23,42,0.08)]"
                  : "border-border/70 bg-muted/25",
              )}
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "relative z-10 flex shrink-0 items-center justify-center rounded-full border",
                    compact ? "h-7 w-7" : "h-8 w-8",
                    lit ? (toneClasses[stage.tone ?? "info"]) : "border-border bg-background text-muted-foreground",
                  )}
                >
                  <Icon aria-hidden="true" className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
                </span>
                <div className="min-w-0">
                  {stage.eyebrow && (
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                      {stage.eyebrow}
                    </p>
                  )}
                  <p
                    data-testid={gateTestPrefix ? `${gateTestPrefix.replace("gate", "label")}-${index + 1}` : undefined}
                    className={cn("font-semibold", compact ? "text-xs" : "text-sm")}
                  >
                    {stage.title}
                  </p>
                  <p
                    data-testid={gateTestPrefix ? `${gateTestPrefix.replace("gate", "annotation")}-${index + 1}` : undefined}
                    aria-hidden={!lit}
                    className={cn(
                      "mt-1 break-words leading-5 transition-opacity",
                      compact ? "text-[11px]" : "text-xs",
                      lit ? "text-muted-foreground opacity-100" : "text-slate-700 dark:text-slate-300",
                    )}
                  >
                    {stage.body}
                  </p>
                  {stage.meta && (
                    <p className="mt-2 inline-flex max-w-full rounded-full border border-border bg-muted/35 px-2 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300">
                      <span className="truncate">{stage.meta}</span>
                    </p>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
