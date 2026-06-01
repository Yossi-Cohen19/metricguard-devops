"use client";

import * as React from "react";
import { toast } from "sonner";
import { Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shareTeamCard } from "./share-team-card-action";
import type { TeamSummary } from "@/lib/api";

export interface ShareTeamCardMenuProps {
  team: TeamSummary;
  previousCost: number;
}

export function ShareTeamCardMenu({ team, previousCost }: ShareTeamCardMenuProps) {
  const [pending, start] = React.useTransition();
  const handleShare = () => {
    start(async () => {
      try {
        const res = await shareTeamCard({
          team: {
            name: team.name,
            display_name: team.display_name,
            monthlyCost: team.estimated_cost,
            weekOverWeekDelta: team.estimated_cost - previousCost,
          },
          demoMode: true, // documented invariant; server-side enforced regardless
        });
        toast.success("Canva card ready", {
          description: "Open the design to fine-tune before sharing.",
          action: { label: "Open", onClick: () => window.open(res.editUrl, "_blank", "noopener,noreferrer") },
        });
      } catch (e) {
        toast.error("Canva share failed", { description: e instanceof Error ? e.message : String(e) });
      }
    });
  };
  return (
    <Button size="sm" variant="ghost" onClick={handleShare} disabled={pending} aria-label={`Share ${team.display_name} to Canva`}>
      <Share2 aria-hidden="true" className="h-3.5 w-3.5" />
      <span className="ml-1.5 text-xs">{pending ? "Composing…" : "Share"}</span>
    </Button>
  );
}
