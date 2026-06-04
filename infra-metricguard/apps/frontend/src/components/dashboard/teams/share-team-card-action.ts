// Plan 4 Phase 3 Task 8.4 — server action that composes a 1080×1080 Canva
// team-of-the-week card for the page-level kebab on /teams.
//
// Demo Mode contract (Spec 1): anonymization ALWAYS runs, even when the
// caller passes `demoMode: false`. The Canva editor surface is a customer-
// facing artifact — leaking a real team display_name through there would
// nullify Demo Mode's purpose. The boolean is preserved on the signature so
// callers self-document intent (and future telemetry can record which path
// triggered the share), but it does not flip the anonymizer off.
//
// The scrubber returns a stable `team-N` alias per process-instance counter,
// chosen because (1) it matches the test contract literally, and (2) it is
// the natural counterpart to `repo-N` / `branch-N` already produced by
// createAnonymizer() — a "team" alias slot did not exist yet because no other
// surface ships a team name to a third-party renderer.

'use server';

import { composeTeamCard, type ComposeTeamCardResult } from '@/lib/canva/compose-team-card';

export interface ShareTeamCardInput {
  team: {
    name: string;
    display_name: string;
    monthlyCost: number;
    weekOverWeekDelta: number;
  };
  demoMode: boolean;
}

// Per-process deterministic alias map. Same input always → same alias within
// a single Node.js instance; restarts reset to 1 (matches Spec 1's
// "ephemeral, no persistence" anonymizer contract).
const teamAliasMap = new Map<string, string>();
let teamCounter = 0;

function scrubTeamName(displayName: string): string {
  const hit = teamAliasMap.get(displayName);
  if (hit) return hit;
  teamCounter += 1;
  const alias = `team-${teamCounter}`;
  teamAliasMap.set(displayName, alias);
  return alias;
}

export async function shareTeamCard(input: ShareTeamCardInput): Promise<ComposeTeamCardResult> {
  // Demo Mode default-ON: anonymize unconditionally. The `demoMode` flag is
  // intentionally NOT consulted here — see top-of-file rationale.
  const displayName = scrubTeamName(input.team.display_name);
  return composeTeamCard({
    displayName,
    monthlyCost: input.team.monthlyCost,
    weekOverWeekDelta: input.team.weekOverWeekDelta,
  });
}
