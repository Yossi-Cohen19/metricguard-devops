import { describe, it, expect, vi, beforeEach } from 'vitest';
import { composeTeamCard } from '@/lib/canva/compose-team-card';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';

vi.mock('@/lib/canva/compose-team-card', () => ({
  composeTeamCard: vi.fn(async () => ({ editUrl: 'https://canva.com/design/edit/X' })),
}));

beforeEach(() => vi.clearAllMocks());

describe('shareTeamCard server action — Demo Mode default-ON contract', () => {
  it('always invokes anonymize() before calling composeTeamCard, even when caller passes demoMode=false', async () => {
    const { shareTeamCard } = await import('@/components/dashboard/teams/share-team-card-action');
    await shareTeamCard({
      team: { name: 'team-payments', display_name: 'Payments', monthlyCost: 5200, weekOverWeekDelta: 400 },
      demoMode: false, // explicit override attempt
    });
    const [args] = (composeTeamCard as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(args.displayName).not.toBe('Payments');
    expect(args.displayName).toMatch(/^team-/i); // anonymized to team-N
    expect(args.monthlyCost).toBe(5200); // dollar amounts preserved per anonymize contract
  });

  it('returns the Canva edit URL on success', async () => {
    const { shareTeamCard } = await import('@/components/dashboard/teams/share-team-card-action');
    const result = await shareTeamCard({
      team: { name: 'team-payments', display_name: 'Payments', monthlyCost: 5200, weekOverWeekDelta: 400 },
      demoMode: true,
    });
    expect(result).toEqual({ editUrl: 'https://canva.com/design/edit/X' });
  });
});

describe('createAnonymizer smoke (ensures the Spec 1 contract still holds for team names)', () => {
  it('maps display_name through a stable scrubber within one instance', () => {
    const a = createAnonymizer();
    expect(a.scrubIdentifier('Payments')).toMatch(/^fn_/); // PascalCase -> fn_X per anonymize.ts contract
  });
});
