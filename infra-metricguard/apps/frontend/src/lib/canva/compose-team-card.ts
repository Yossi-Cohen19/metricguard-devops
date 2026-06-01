// Wraps Plan 1 Inc 6's Canva Connect element-composition path. Compose a
// 1080×1080 team-of-the-week card with team name, monthly waste, week-over-week
// delta, and the MetricGuard logo. Returns a Canva edit URL so the user can
// fine-tune in Canva before sharing. This module stays server-only (do not
// import from a client island).
//
// For Plan 2 Inc 3 we ship the typed contract + a thin POST to the Canva
// proxy route that Plan 1 Inc 6 introduces (/api/canva/compose). When that
// route is unavailable the function throws a recognizable error the UI catches.

export interface ComposeTeamCardInput {
  displayName: string;        // anonymized BEFORE entering this function — see action
  monthlyCost: number;        // dollars
  weekOverWeekDelta: number;  // positive = worse, negative = better
}

export interface ComposeTeamCardResult {
  editUrl: string;
}

export async function composeTeamCard(input: ComposeTeamCardInput): Promise<ComposeTeamCardResult> {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "";
  const res = await fetch(`${baseUrl}/api/canva/compose`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ template: "team-of-the-week", input }),
  });
  if (!res.ok) {
    throw new Error(`Canva compose failed: ${res.status}`);
  }
  return (await res.json()) as ComposeTeamCardResult;
}
