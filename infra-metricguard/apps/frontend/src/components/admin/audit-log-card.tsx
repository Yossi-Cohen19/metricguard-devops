import { ScrollText } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminState } from "./admin-state";
import type { AdminAuditEntry } from "@/lib/api";

// P5-ADMIN-012 (Batch D): renders the founder mutation audit trail. Each row is
// one admin action with its reason; the actor is the founder (AdminGuard-gated).

export function AdminAuditLogCard({
  entries,
  title = "Admin audit log",
  loadError = false,
}: {
  entries: AdminAuditEntry[];
  title?: string;
  loadError?: boolean;
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ScrollText aria-hidden="true" className="h-4 w-4" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loadError ? (
          <AdminState title="Audit log unavailable" tone="error">
            Mutation history could not be loaded from the admin API.
          </AdminState>
        ) : entries.length === 0 ? (
          <AdminState title="No admin actions recorded">
            Founder mutations will appear here with actor, reason, and timestamp.
          </AdminState>
        ) : (
          <ul className="divide-y divide-border">
            {entries.map((e) => (
              <li key={e.id} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {e.action}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {new Date(e.created_at).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{e.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
