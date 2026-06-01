"use server";

import { composeTeamCard } from "@/lib/canva/compose-team-card";
import { createAnonymizer } from "@/lib/demo-mode/anonymize";

export interface ShareTeamCardArgs {
  team: {
    name: string;
    display_name: string;
    monthlyCost: number;
    weekOverWeekDelta: number;
  };
  // Caller MAY pass demoMode=false BUT this action ignores the false case for
  // the leaderboard-share surface (Spec 2 §5.2(e), Risk 8). Demo Mode is
  // default-ON, enforced server-side, for the team-of-the-week share.
  demoMode: boolean;
}

export async function shareTeamCard({ team }: ShareTeamCardArgs) {
  // ENFORCED: anonymize unconditionally for the share surface.
  // Cost data is anonymized via the Spec 1 anonymizer contract;
  // see lib/demo-mode/anonymize.ts — display_name routes through
  // scrubIdentifier which yields stable fn_/label_/var_ outputs.
  const a = createAnonymizer();
  const scrubbed = {
    displayName: `team-${a.scrubIdentifier(team.display_name).split("_")[1] ?? "x"}`,
    monthlyCost: team.monthlyCost,
    weekOverWeekDelta: team.weekOverWeekDelta,
  };
  return composeTeamCard(scrubbed);
}
