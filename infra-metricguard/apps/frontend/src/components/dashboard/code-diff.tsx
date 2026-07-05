"use client";

import { type ComponentProps, useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Check, Copy, FileCode } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface Props {
  codeBefore: string;
  codeAfter: string;
  filePath: string;
  startLine: number;
  language?: string;
  beforeBadgeLabel?: string;
  afterBadgeLabel?: string;
  afterTitle?: string;
}

function detectLanguage(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    go: "go", py: "python", ts: "typescript", tsx: "tsx", js: "javascript",
    json: "json", yaml: "yaml", yml: "yaml", sql: "sql", rs: "rust",
  };
  return map[ext || ""] || "go";
}

const customStyle = {
  ...oneDark,
  comment: { ...oneDark.comment, color: "#9ca3af" },
  prolog: { ...oneDark.prolog, color: "#9ca3af" },
  doctype: { ...oneDark.doctype, color: "#9ca3af" },
  cdata: { ...oneDark.cdata, color: "#9ca3af" },
  'pre[class*="language-"]': {
    ...oneDark['pre[class*="language-"]'],
    background: "transparent",
    margin: 0,
    padding: 0,
    fontSize: "12.5px",
    lineHeight: "1.7",
    fontFamily: "'JetBrains Mono', Menlo, monospace",
  },
  'code[class*="language-"]': {
    ...oneDark['code[class*="language-"]'],
    background: "transparent",
    fontSize: "12.5px",
    fontFamily: "'JetBrains Mono', Menlo, monospace",
  },
};

function FocusablePre({ tabIndex, ...props }: ComponentProps<"pre">) {
  return <pre {...props} tabIndex={tabIndex ?? 0} />;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button variant="ghost" size="sm" onClick={handleCopy} className="h-7 gap-1.5 text-xs">
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      {copied ? "Copied" : "Copy snippet"}
    </Button>
  );
}

export function CodeDiff({
  codeBefore,
  codeAfter,
  filePath,
  startLine,
  language,
  beforeBadgeLabel = "BEFORE",
  afterBadgeLabel = "AFTER",
  afterTitle = "Remediation",
}: Props) {
  const lang = language || detectLanguage(filePath);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Before */}
      <div className="overflow-hidden rounded-lg border border-red-500/20">
        <div className="flex items-center justify-between border-b border-red-500/20 bg-red-500/5 px-3 py-2">
          <div className="flex items-center gap-2">
            <Badge variant="critical" className="text-[10px] px-1.5 py-0">{beforeBadgeLabel}</Badge>
            <span className="flex items-center gap-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              <FileCode className="h-3 w-3" />
              {filePath}:{startLine}
            </span>
          </div>
        </div>
        <div className="overflow-x-auto bg-[#0d1117] p-4">
          <SyntaxHighlighter
            language={lang}
            style={customStyle}
            PreTag={FocusablePre}
            wrapLines
            lineProps={() => ({ style: { background: "rgba(239, 68, 68, 0.04)" } })}
          >
            {codeBefore}
          </SyntaxHighlighter>
        </div>
      </div>

      {/* After */}
      <div className="overflow-hidden rounded-lg border border-emerald-500/20">
        <div className="flex items-center justify-between border-b border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
          <div className="flex items-center gap-2">
            <Badge
              variant="success"
              className="text-[10px] px-1.5 py-0 text-emerald-900 dark:text-emerald-300"
            >
              {afterBadgeLabel}
            </Badge>
            <span className="text-[11px] text-slate-700 dark:text-slate-300">
              {afterTitle}
            </span>
          </div>
          <CopyButton text={codeAfter} />
        </div>
        <div className="overflow-x-auto bg-[#0d1117] p-4">
          <SyntaxHighlighter
            language={lang}
            style={customStyle}
            PreTag={FocusablePre}
            wrapLines
            lineProps={() => ({ style: { background: "rgba(34, 197, 94, 0.04)" } })}
          >
            {codeAfter}
          </SyntaxHighlighter>
        </div>
      </div>
    </div>
  );
}
