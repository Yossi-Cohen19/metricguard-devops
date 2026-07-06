import { notFound } from "next/navigation";
import { Users } from "lucide-react";
import { EmptyStateTeams } from "@/components/dashboard/empty-state-teams";
import { PageHeader } from "@/components/dashboard/page-header";
import { TeamOnboardingProgress } from "@/components/dashboard/teams/team-onboarding-progress";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default function DevtestTeamsPage() {
  if (!isDevtestAccessible()) notFound();

  return (
    <main className="min-h-screen bg-background p-6 text-foreground">
      <div className="mx-auto max-w-7xl space-y-6">
        <PageHeader
          eyebrow="FINOPS · TEAMS"
          title="CODEOWNERS Leaderboard"
          icon={Users}
          subtitle={
            <>
              FinOps debt by team, ranked by estimated monthly waste. Period:{" "}
              <span className="font-mono">30d</span>.
            </>
          }
        />
        <EmptyStateTeams />
        <TeamOnboardingProgress />
      </div>
    </main>
  );
}
