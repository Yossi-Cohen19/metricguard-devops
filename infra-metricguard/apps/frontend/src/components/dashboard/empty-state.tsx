import Link from "next/link";
import { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Terminal, Github, ArrowRight } from "lucide-react";

type Variant = "no-scans" | "no-license";

interface EmptyStateProps {
  variant?: Variant;
  /** Page-specific copy shown above the CTA block. */
  title?: string;
  description?: ReactNode;
  /** When true, swap the install CTA for a "your license is provisioning" message. */
  pending?: boolean;
  /** Where the "View public demo" link points. Defaults to /preview (overview). */
  previewHref?: string;
}

const DEFAULT_COPY: Record<Variant, { title: string; description: ReactNode }> = {
  "no-scans": {
    title: "No scans uploaded yet",
    description: (
      <>
        Run a scan with{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">--upload</code>{" "}
        to populate your dashboard. Findings, FinOps debt, and CODEOWNERS leaderboards
        will appear here.
      </>
    ),
  },
  "no-license": {
    title: "License key not ready yet",
    description: (
      <>
        We&apos;re provisioning your organisation. Refresh in a few seconds, or visit{" "}
        <Link href="/settings" className="underline underline-offset-2 hover:text-foreground">
          Settings
        </Link>{" "}
        to copy your key.
      </>
    ),
  },
};

export function EmptyState({
  variant = "no-scans",
  title,
  description,
  pending = false,
  previewHref = "/preview",
}: EmptyStateProps) {
  const copy = DEFAULT_COPY[variant];
  const heading = title ?? copy.title;
  const body = description ?? copy.description;

  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center justify-center gap-6 py-12 text-center">
        <div className="rounded-full bg-primary/10 p-3">
          <Terminal aria-hidden="true" className="h-6 w-6 text-primary" />
        </div>

        <div className="max-w-md space-y-2">
          <h3 className="text-lg font-semibold">{heading}</h3>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>

        {!pending && variant === "no-scans" && (
          <div className="w-full max-w-xl space-y-3">
            {/*
              Plan 4 Phase 3 C-6 / Task 7.4 — mobile-safe CLI snippet.
              Two-line continuation (`\`) plus `whitespace-pre-wrap` +
              `break-words` so iPhone-SE users see the full
              `--license-key $MG_LICENSE_KEY` flag without horizontal
              scrolling. Replaces the old `whitespace-pre overflow-x-auto`
              pair which truncated on narrow viewports.
            */}
            <pre
              data-testid="empty-state-cli-snippet"
              className="rounded-lg border bg-muted/40 px-4 py-3 text-left text-xs font-mono leading-relaxed text-foreground/90 whitespace-pre-wrap break-words"
            >
              <span className="text-muted-foreground">$ </span>pip install metricguard
              {"\n"}
              <span className="text-muted-foreground">$ </span>metricguard scan . --upload \
              {"\n  "}--license-key $MG_LICENSE_KEY
            </pre>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-center gap-3">
              <Button asChild variant="default" size="sm" className="gap-2">
                <Link href="/settings#license-key">
                  Get license key
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm" className="gap-2 border-primary/40 text-primary hover:bg-primary/10">
                <Link href={previewHref}>
                  View public demo
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                </Link>
              </Button>
              {/*
                Plan 4 Phase 3 C-6 / Task 7.4 — GitHub Action CTA hierarchy.
                On mobile the ghost variant reads as body text; promote it
                to a bordered tertiary action so it doesn't disappear. At
                ≥640px (`sm:`) restore the original borderless ghost.
              */}
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="gap-2 border border-border text-foreground/80 sm:border-0 sm:text-foreground"
              >
                <a
                  href="https://github.com/Yossi-Cohen19/MetricGuard#github-action"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Github aria-hidden="true" className="h-3.5 w-3.5" />
                  GitHub Action
                </a>
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
