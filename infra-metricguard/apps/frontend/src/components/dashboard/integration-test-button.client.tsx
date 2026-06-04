'use client';

import { useId, useState } from 'react';
import { Send, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface Props {
  provider: 'slack' | 'jira';
  enabled: boolean;
  hasCredentials: boolean;
}

const PROVIDER_LABEL: Record<Props['provider'], string> = {
  slack: 'Slack',
  jira: 'Jira',
};

export function IntegrationTestButton({ provider, enabled, hasCredentials }: Props) {
  const [sending, setSending] = useState(false);
  const hintId = useId();
  const label = PROVIDER_LABEL[provider];
  const disabled = !enabled || !hasCredentials || sending;

  // Empty-state discoverability (Gap 4): always render so onboarding admins
  // see the feature exists. Tooltip + visually-hidden describedby tell them
  // exactly which step unlocks it.
  const hint = !hasCredentials
    ? `Configure ${label} to enable Send test — once credentials are saved, fire a [TEST] alert without waiting for a real CRITICAL finding.`
    : !enabled
      ? `Turn ${label} on to fire a [TEST] alert.`
      : `Send a [TEST] ${label} alert to your channel.`;

  async function handleSend() {
    if (disabled) return;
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
    <>
      <button
        type="button"
        onClick={handleSend}
        disabled={disabled}
        title={hint}
        aria-describedby={hintId}
        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
      >
        {sending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
        Send test
      </button>
      <span id={hintId} className="sr-only">{hint}</span>
    </>
  );
}
