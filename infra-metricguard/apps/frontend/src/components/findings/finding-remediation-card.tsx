import { FileCode, ShieldCheck } from "lucide-react";
import { CodeDiff } from "@/components/dashboard/code-diff-dynamic.client";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

interface FindingRemediationCardProps {
  remediationHint?: string | null;
  codeBefore?: string[] | null;
  codeAfter?: string[] | null;
  filePath: string;
  startLine: number;
}

function hasCode(lines: string[] | null | undefined): lines is string[] {
  return Array.isArray(lines) && lines.length > 0;
}

function CodeContextPanel({
  code,
  filePath,
  startLine,
  title,
  tone,
}: {
  code: string;
  filePath: string;
  startLine: number;
  title: string;
  tone: "current" | "recommended";
}) {
  const toneClass =
    tone === "recommended"
      ? "border-severity-resolved/25 bg-severity-resolved/5"
      : "border-border bg-muted/35";

  return (
    <div data-testid={`remediation-${tone}-code`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </p>
        <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <FileCode aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <code className="truncate">
            {filePath}:{startLine}
          </code>
        </span>
      </div>
      <pre className={`overflow-x-auto rounded-md border p-3 text-xs leading-5 ${toneClass}`}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function FindingRemediationCard({
  remediationHint,
  codeBefore,
  codeAfter,
  filePath,
  startLine,
}: FindingRemediationCardProps) {
  const hasCodeBefore = hasCode(codeBefore);
  const hasCodeAfter = hasCode(codeAfter);
  const hasRemediation = Boolean(remediationHint || hasCodeBefore || hasCodeAfter);
  const displayLine = Number.isFinite(startLine) && startLine > 0 ? startLine : 1;

  if (!hasRemediation) return null;

  const before = hasCodeBefore ? codeBefore.join("\n") : "";
  const after = hasCodeAfter ? codeAfter.join("\n") : "";

  return (
    <Card data-testid="finding-remediation-card">
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold leading-none tracking-tight">
            Remediation
          </h2>
          <Badge
            variant={hasCodeAfter ? "success" : "secondary"}
            className={hasCodeAfter ? "text-emerald-900 dark:text-emerald-300" : undefined}
          >
            {hasCodeAfter ? "Suggested fix" : "Guidance"}
          </Badge>
        </div>
        {remediationHint && (
          <p data-testid="remediation-guidance" className="text-sm leading-relaxed text-muted-foreground">
            {remediationHint}
          </p>
        )}
      </CardHeader>

      {hasCodeBefore && hasCodeAfter && (
        <CardContent>
          <CodeDiff
            codeBefore={before}
            codeAfter={after}
            filePath={filePath}
            startLine={displayLine}
            beforeBadgeLabel="CURRENT"
            afterBadgeLabel="EXAMPLE"
            afterTitle="Guidance"
          />
        </CardContent>
      )}

      {hasCodeBefore && !hasCodeAfter && (
        <CardContent className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
            <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div>
              <p className="font-medium">Suggested guidance</p>
              <p className="text-slate-700 dark:text-muted-foreground">
                Use the guidance above while reviewing the risky context below.
              </p>
            </div>
          </div>
          <CodeContextPanel
            title="Current code / context"
            code={before}
            filePath={filePath}
            startLine={displayLine}
            tone="current"
          />
        </CardContent>
      )}

      {!hasCodeBefore && hasCodeAfter && (
        <CardContent>
          <CodeContextPanel
            title="Example bounded code"
            code={after}
            filePath={filePath}
            startLine={displayLine}
            tone="recommended"
          />
        </CardContent>
      )}
    </Card>
  );
}
