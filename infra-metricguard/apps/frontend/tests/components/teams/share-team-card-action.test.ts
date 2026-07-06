import { describe, it, expect, vi, beforeEach } from 'vitest';
import { composeTeamCard } from '@/lib/canva/compose-team-card';

vi.mock('@/lib/canva/compose-team-card', () => ({
  composeTeamCard: vi.fn(async () => ({ editUrl: 'https://canva.com/design/edit/X' })),
}));

beforeEach(() => vi.clearAllMocks());

describe('shareTeamCard server action', () => {
  it('passes the real team display name to composeTeamCard', async () => {
    const { shareTeamCard } = await import('@/components/dashboard/teams/share-team-card-action');
    await shareTeamCard({
      team: { name: 'team-payments', display_name: 'Payments', monthlyCost: 5200, weekOverWeekDelta: 400 },
    });
    const [args] = (composeTeamCard as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(args.displayName).toBe('Payments');
    expect(args.monthlyCost).toBe(5200);
  });

  it('returns the Canva edit URL on success', async () => {
    const { shareTeamCard } = await import('@/components/dashboard/teams/share-team-card-action');
    const result = await shareTeamCard({
      team: { name: 'team-payments', display_name: 'Payments', monthlyCost: 5200, weekOverWeekDelta: 400 },
    });
    expect(result).toEqual({ editUrl: 'https://canva.com/design/edit/X' });
  });
});
