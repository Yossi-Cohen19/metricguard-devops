"use client";

import { useState } from "react";
import { Loader2, TicketCheck, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

interface Props {
  findingId: string;
  existingKey: string;
}

export function JiraButton({ findingId, existingKey }: Props) {
  const [issueKey, setIssueKey] = useState(existingKey);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [justCreated, setJustCreated] = useState(false);

  if (issueKey) {
    return (
      <Badge variant="outline" className="gap-1 py-1.5">
        {justCreated && <CheckCircle2 className="h-3.5 w-3.5 text-green-400" />}
        <TicketCheck className="h-3.5 w-3.5" />
        {issueKey}
      </Badge>
    );
  }

  const handleCreate = async () => {
    setLoading(true);
    setError("");

    try {
      const res = await fetch(`/api/proxy/findings/${findingId}/jira`, {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to create Jira issue");
        return;
      }

      setIssueKey(data.jira_issue_key);
      setJustCreated(true);
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" size="sm" onClick={handleCreate} disabled={loading}>
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <TicketCheck className="h-3.5 w-3.5" />
        )}
        {loading ? "Creating..." : "Create Jira Issue"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
