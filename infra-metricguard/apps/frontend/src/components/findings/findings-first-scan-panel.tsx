import Link from "next/link";
import { ArrowRight, BadgeDollarSign, FileSearch, GitBranch, Terminal } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

const COMMAND = `$ pip install metricguard
$ metricguard scan . --upload \\
  --license-key $MG_LICENSE_KEY`;

const OUTCOMES = [
  {
    label: "Highest ROI first",
    value: "$ / min",
    helper: "Findings sort by monthly waste divided by estimated fix time.",
    icon: BadgeDollarSign,
  },
  {
    label: "DFA + SSA evidence",
    value: "Trace",
    helper: "Each row carries source, sink, confidence, and remediation context.",
    icon: FileSearch,
  },
  {
    label: "Owner routing",
    value: "CODEOWNERS",
    helper: "Teams and policies light up when the scan includes repository ownership.",
    icon: GitBranch,
  },
] as const;

export function FindingsFirstScanPanel() {
  return (
    <Card className="overflow-hidden border-dashed">
      <div className="grid gap-0 lg:grid-cols-[1fr_1.1fr]">
        <div className="border-b border-border p-6 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-primary/10 p-2">
              <Terminal aria-hidden="true" className="h-4 w-4 text-primary" />
            </span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Activation path
              </p>
              <h2 className="text-xl font-semibold tracking-tight">
                Run one scan, get the triage surface.
              </h2>
            </div>
          </div>

          <pre className="mt-5 whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-4 text-left font-mono text-xs leading-relaxed text-foreground/90">
            {COMMAND}
          </pre>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="sm" className="gap-2">
              <Link href="/settings#license-key">
                Get license key
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="gap-2 border-primary/40 text-primary hover:bg-primary/10"
            >
              <Link href="/preview/findings">
                View public demo
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>

        <div className="grid gap-3 p-6 sm:grid-cols-3 lg:grid-cols-1">
          {OUTCOMES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="rounded-lg border border-border/80 bg-card/60 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-medium">{item.label}</p>
                  <Icon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
                </div>
                <p className="mt-2 font-mono text-lg font-semibold tabular-nums text-foreground">
                  {item.value}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {item.helper}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
