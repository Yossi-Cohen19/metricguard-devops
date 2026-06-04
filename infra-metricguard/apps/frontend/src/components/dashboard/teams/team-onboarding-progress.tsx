import { Card } from '@/components/ui/card';
import { Check, Circle, Users } from 'lucide-react';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget for
// /teams. Renders a 3-step onboarding progression so the empty Teams
// page matches the above-the-fold density of /overview and /findings.
// Pure RSC.

export interface OnboardingStep {
  id: 'invite' | 'codeowners' | 'scan';
  label: string;
  done: boolean;
}

const DEFAULT_STEPS: ReadonlyArray<OnboardingStep> = [
  { id: 'invite', label: 'Invite team members to your organisation', done: false },
  { id: 'codeowners', label: 'Add a CODEOWNERS file to each repo', done: false },
  { id: 'scan', label: 'Run your first scan to populate the leaderboard', done: false },
];

export interface TeamOnboardingProgressProps {
  steps?: ReadonlyArray<OnboardingStep>;
}

export function TeamOnboardingProgress({
  steps = DEFAULT_STEPS,
}: TeamOnboardingProgressProps) {
  const completed = steps.filter((s) => s.done).length;
  const total = steps.length;

  return (
    <Card
      data-testid="empty-state-supporting-widget"
      className="p-4"
      aria-label="Teams onboarding progress (empty)"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Users aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">Teams onboarding</h3>
        </div>
        <span
          data-testid="onboarding-progress-counter"
          className="font-mono text-xs tabular-nums text-muted-foreground"
        >
          {completed}/{total}
        </span>
      </div>
      <ol className="space-y-2">
        {steps.map((step) => (
          <li
            key={step.id}
            data-testid={`onboarding-step-${step.id}`}
            className="flex items-start gap-2 text-sm"
          >
            {step.done ? (
              <Check
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--mg-ok))]"
              />
            ) : (
              <Circle
                aria-hidden="true"
                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
              />
            )}
            <span className={step.done ? 'text-muted-foreground line-through' : ''}>
              {step.label}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
