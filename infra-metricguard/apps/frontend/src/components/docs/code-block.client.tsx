"use client";

import { useCallback, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  code: string;
  filename?: string;
  language?: string;
  className?: string;
};

export function CodeBlock({ code, filename, language, className }: Props) {
  const [copied, setCopied] = useState(false);

  const onCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      // Analytics: docs_copy_button_click — wired by parent in Task 9
      window.dispatchEvent(new CustomEvent("mg:docs_copy", { detail: { target: filename ?? language ?? "code" } }));
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Graceful: clipboard API may be blocked in some browsers / iframes.
      setCopied(false);
    }
  }, [code, filename, language]);

  return (
    <figure className={cn("overflow-hidden rounded-lg border border-border/50 bg-[#0a0e14]", className)}>
      {filename && (
        <figcaption className="flex items-center justify-between border-b border-border/40 bg-black/40 px-3 py-1.5">
          <span className="font-mono text-[11px] text-muted-foreground">{filename}</span>
        </figcaption>
      )}
      <div className="relative">
        <button
          type="button"
          onClick={onCopy}
          aria-label="Copy code"
          className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-border/40 bg-black/50 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
        <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-foreground/90">
          <code>{code}</code>
        </pre>
      </div>
    </figure>
  );
}
