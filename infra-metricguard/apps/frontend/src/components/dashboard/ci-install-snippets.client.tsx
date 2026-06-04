'use client';

// Spec 2 §8.2(b) — CIInstallSnippets.
// 3-flavor (GitHub Actions / GitLab CI / shell) copy-paste accordion.
// Display shows the MASKED key; Copy writes the REAL key to the clipboard
// (same masked-display + real-clipboard pattern as LicenseKeyManager).
// Viewers (no rawKey) get Copy disabled.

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

  async function handleCopy(id: string, displayBody: string) {
    if (!rawKey) return;
    const realBody = displayBody.replaceAll(maskedKey, rawKey);
    await navigator.clipboard.writeText(realBody);
    setCopiedId(id);
    toast.success(`Copied ${id} snippet — paste into your CI`);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <details className="mt-6 group rounded-xl border border-border bg-background p-6 open:pb-6">
      <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold marker:hidden [&::-webkit-details-marker]:hidden">
        <span>CI install snippets — copy a starter config</span>
        <span className="text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
        <span className="hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Display shows masked key; Copy writes the real key to clipboard.
      </p>
      <Tabs defaultValue="github" className="mt-4">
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
                onClick={() => handleCopy(s.id, s.body)}
                disabled={!rawKey}
                className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={`Copy ${s.title} snippet`}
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
