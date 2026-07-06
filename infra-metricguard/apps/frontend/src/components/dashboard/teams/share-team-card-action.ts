// Plan 4 Phase 3 Task 8.4 — server action that composes a 1080×1080 Canva
// team-of-the-week card for the page-level kebab on /teams.
//
'use server';

import { composeTeamCard, type ComposeTeamCardResult } from '@/lib/canva/compose-team-card';

export interface ShareTeamCardInput {
  team: {
    name: string;
    display_name: string;
    monthlyCost: number;
    weekOverWeekDelta: number;
  };
}

export async function shareTeamCard(input: ShareTeamCardInput): Promise<ComposeTeamCardResult> {
  return composeTeamCard({
    displayName: input.team.display_name,
    monthlyCost: input.team.monthlyCost,
    weekOverWeekDelta: input.team.weekOverWeekDelta,
  });
}
