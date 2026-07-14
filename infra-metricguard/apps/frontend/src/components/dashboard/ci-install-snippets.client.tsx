'use client';

// Dashboard CI starters for Credits and Enterprise.
// Display shows the masked key. Copying remains disabled while Phase 3
// artifact coordinates are placeholders, and viewers without a raw key
// cannot copy after those coordinates are published.

import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { buildSnippets } from '@/lib/settings/ci-snippets';
import { Copy, Check } from 'lucide-react';
import { toast } from 'sonner';

interface Props {
  maskedKey: string;
  rawKey: string | null;
}

export function CIInstallSnippets({ maskedKey, rawKey }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const snippets = buildSnippets({ maskedKey });

  async function handleCopy(id: string, displayBody: string, provisional: boolean) {
    if (!rawKey || provisional) return;
    const realBody = displayBody.replaceAll(maskedKey, rawKey);
    await navigator.clipboard.writeText(realBody);
    setCopiedId(id);
    toast.success(`Copied ${id} snippet. Paste it into your CI.`);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <details className="mt-6 group rounded-xl border border-border bg-background p-6 open:pb-6">
      <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
        <span>CI install snippets</span>
        <span className="text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
        <span className="hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Display shows masked key; Copy writes the real key to clipboard.
      </p>
      <p className="mt-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
        Phase 3 artifact references are still pending. Review these starter configurations now;
        copying remains disabled until the approved Action, package, and image references replace
        every placeholder.
      </p>
      <Tabs defaultValue="github-credits" className="mt-4">
        <TabsList>
          {snippets.map((s) => (
            <TabsTrigger key={s.id} value={s.id}>
              {s.title}
            </TabsTrigger>
          ))}
        </TabsList>
        {snippets.map((s) => (
          <TabsContent key={s.id} value={s.id} className="mt-2">
            <div className="relative">
              <pre className="overflow-x-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-5 tabular-nums">
                <code>{s.body}</code>
              </pre>
              <button
                type="button"
                onClick={() => handleCopy(s.id, s.body, s.provisional)}
                disabled={!rawKey || s.provisional}
                className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={
                  s.provisional
                    ? `${s.title} snippet unavailable until Phase 3 artifacts are approved`
                    : `Copy ${s.title} snippet`
                }
              >
                {copiedId === s.id ? (
                  <Check className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                Copy
              </button>
            </div>
          </TabsContent>
        ))}
      </Tabs>
    </details>
  );
}
