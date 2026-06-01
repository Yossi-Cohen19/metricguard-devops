'use client';

import { useState } from 'react';
import { Send, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface Props {
  provider: 'slack' | 'jira';
  enabled: boolean;
  hasCredentials: boolean;
}

export function IntegrationTestButton({ provider, enabled, hasCredentials }: Props) {
  const [sending, setSending] = useState(false);
  if (!enabled || !hasCredentials) return null;

  async function handleSend() {
    setSending(true);
    try {
      const res = await fetch(`/api/proxy/integrations/${provider}/test`, { method: 'POST' });
      if (res.ok) {
        toast.success(`Sent [TEST] ${provider === 'slack' ? 'Slack message' : 'Jira ticket'} — check your channel`);
      } else {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        toast.error(`Test failed: ${err.error}`);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleSend}
      disabled={sending}
      className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:opacity-50"
    >
      {sending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
      Send test
    </button>
  );
}
