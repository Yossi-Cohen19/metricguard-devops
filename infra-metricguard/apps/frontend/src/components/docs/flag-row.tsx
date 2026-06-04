"use client";

import { useCallback, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type FlagStatus = "stable" | "preview" | "deprecated";

type FlagRowProps = {
  flag: string;
  defaultValue?: string;
  enterpriseOnly?: boolean;
  status?: FlagStatus;
  /**
   * Optional in-page anchor to a recipe section that actually uses this flag.
   * Renders a subdued "↗ See in example" jump link beside the help text when
   * provided. Spec §7.4 — restores the try-it loop without overwhelming the
   * lower-traffic flags.
   */
  exampleHref?: string;
  children: React.ReactNode;
};

const STATUS_STYLES: Record<FlagStatus, string> = {
  stable: "border-emerald-500/40 text-emerald-300",
  preview: "border-amber-500/40 text-amber-300",
  deprecated: "border-red-500/40 text-red-300",
};

export function FlagRow({ flag, defaultValue, enterpriseOnly, status, exampleHref, children }: FlagRowProps) {
  const [copied, setCopied] = useState(false);
  const onCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(flag);
      setCopied(true);
      window.dispatchEvent(new CustomEvent("mg:docs_copy", { detail: { target: "flag" } }));
      window.setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard blocked */ }
  }, [flag]);

  return (
    <div className="grid grid-cols-1 gap-3 border-b border-border/40 py-4 last:border-b-0 md:grid-cols-[260px_1fr] md:gap-6">
      <div className="space-y-1.5">
        <div className="flex items-start gap-1.5">
          <code className="block break-all rounded-md bg-[#0a0e14] px-2.5 py-1.5 font-mono text-xs text-primary">
            {flag}
          </code>
          <button
            type="button"
            onClick={onCopy}
            aria-label="Copy flag"
            className="mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-md border border-border/40 text-muted-foreground hover:text-foreground"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {defaultValue && (
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground/70">
              default: <span className="text-foreground/80 normal-case">{defaultValue}</span>
            </span>
          )}
          {enterpriseOnly && (
            <Badge variant="default" className="text-[10px]">Enterprise</Badge>
          )}
          {status && (
            <span className={cn("rounded-full border px-1.5 py-0 text-[10px] uppercase tracking-wider", STATUS_STYLES[status])}>
              {status}
            </span>
          )}
        </div>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {children}
        {exampleHref && (
          <a
            href={exampleHref}
            className="ml-2 inline-flex items-center gap-0.5 font-mono text-[10px] uppercase tracking-wider text-primary/80 hover:text-primary"
          >
            <span aria-hidden>↗</span> See in example
          </a>
        )}
      </p>
    </div>
  );
}
