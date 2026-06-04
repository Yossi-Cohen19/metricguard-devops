import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Users } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/page-header';

describe('<PageHeader /> (Bold-Editorial type ramp — GAP 2)', () => {
  it('renders eyebrow + h1 + icon + subtitle in spec shape', () => {
    render(
      <PageHeader
        eyebrow="FINOPS · TEAMS"
        title="CODEOWNERS Leaderboard"
        icon={Users}
        subtitle="FinOps debt by team, ranked by estimated monthly waste."
      />
    );
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(/CODEOWNERS Leaderboard/);
    expect(h1.className).toMatch(/text-3xl/);
    expect(h1.className).toMatch(/md:text-4xl/);
    expect(h1.className).toMatch(/font-bold/);
    expect(h1.className).toMatch(/tracking-tight/);
    const eyebrow = screen.getByText('FINOPS · TEAMS');
    expect(eyebrow.className).toMatch(/font-mono/);
    expect(eyebrow.className).toMatch(/uppercase/);
    expect(eyebrow.className).toMatch(/tracking-wider/);
    expect(eyebrow.className).toMatch(/text-muted-foreground/);
    const icon = h1.querySelector('svg');
    expect(icon?.getAttribute('class')).toMatch(/h-7/);
    expect(icon?.getAttribute('class')).toMatch(/w-7/);
  });
});
