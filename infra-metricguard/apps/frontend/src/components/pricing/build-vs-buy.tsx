import { ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';
import { formatCurrency } from '@/lib/format/currency';

interface BvBColumn {
  testid: string;
  eyebrow: string;
  title: string;
  cost: string;
  bullets: readonly string[];
  emphasized?: boolean;
}

const COLUMNS: readonly BvBColumn[] = [
  {
    testid: 'build-col-diy',
    eyebrow: 'Roll your own',
    title: 'Internal tooling',
    cost: `${formatCurrency(4000)}+ to build · weeks to maintain`,
    bullets: [
      '~1 day senior eng to scaffold',
      'No DFA/SSA — only regex hits',
      'No SARIF, JUnit, or PR comment exporter',
      'Ramp every new hire on the rules',
    ],
  },
  {
    testid: 'build-col-sca',
    eyebrow: 'Generic SCA tool',
    title: 'Snyk / Semgrep / Sonar',
    cost: `From ${formatCurrency(200)}/mo per dev`,
    bullets: [
      'Vuln/license scanning, not metric cardinality',
      'No CREATE-METRIC tracing across packages',
      'No FinOps cost surfacing',
      'No live cardinality feedback',
    ],
  },
  {
    testid: 'build-col-mg',
    eyebrow: 'MetricGuard Enterprise',
    title: 'Purpose-built for cardinality',
    cost: `${formatCurrency(ENTERPRISE_MONTHLY_USD)}/mo · unlimited scans`,
    bullets: [
      '22 languages, 5 SSA engines, 2,063 rules',
      'Live cardinality feedback (LCFL)',
      'SARIF + JUnit + compliance evidence',
      'NBD SLA, on-prem / air-gap available',
    ],
    emphasized: true,
  },
];

export function BuildVsBuy() {
  return (
    <section
      aria-labelledby="build-vs-buy-heading"
      className="mx-auto w-full max-w-6xl px-4 py-20"
    >
      <h2
        id="build-vs-buy-heading"
        className="text-balance text-3xl font-bold tracking-tight md:text-4xl"
      >
        Build vs Buy
      </h2>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        $999/mo lands somewhere between one day of senior-eng time and one missed cardinality
        incident.
      </p>
      <div className="mt-10 grid gap-6 md:grid-cols-3">
        {COLUMNS.map((c) => (
          <article
            key={c.testid}
            data-testid={c.testid}
            className={[
              'flex flex-col rounded-2xl border bg-card p-6',
              c.emphasized ? 'border-[color:var(--mg-danger)]/40 glow-md' : 'border-border',
            ].join(' ')}
          >
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {c.eyebrow}
            </p>
            <h3 className="mt-2 text-xl font-semibold">{c.title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{c.cost}</p>
            <ul className="mt-4 space-y-2 text-sm">
              {c.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
