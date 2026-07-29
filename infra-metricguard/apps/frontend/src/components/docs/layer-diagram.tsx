import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

type Layer = { n: 1 | 2 | 3 | 4 | 5 | 6; title: string; stat: string; body: string };

const LAYERS: Layer[] = [
  { n: 1, title: 'Semgrep pattern matching', stat: `${S.rulesCount} rules`,
    body: `Forward-scan candidate detection across ${S.languages} languages — ~243 AST patterns + ~1,761 generic-mode regex matchers. Intentionally broad; deeper layers prove or suppress.` },
  { n: 2, title: 'DFA backward tracing', stat: '22 engines',
    body: 'Per-language DFA walks each candidate backward through its file looking for proof of boundedness — enum, switch/case, const, ORM schema, known-bounded-name set. Eliminates most false positives.' },
  { n: 3, title: 'SSA inter-procedural taint', stat: '5 engines',
    body: 'Go / TypeScript / C# / Java / Python build SSA call graphs and trace taint across function and module boundaries. SSA-validated findings are held to a higher trust bar.' },
  { n: 4, title: 'Infrastructure & cloud SDKs', stat: '6 scanners',
    body: 'Three infrastructure scanners read YAML / JSON / TOML for Prometheus, OTel, Telegraf, and CloudWatch EMF, and three proactive cloud SDK scanners cover AWS, GCP, and Azure. All six fire even when Semgrep produces no candidates.' },
  { n: 5, title: 'Signal Quality & post-processing', stat: '80+ heuristics',
    body: 'TRUE DANGER / NEEDS REVIEW / NOISE classification + NR Source Resolver + FinOps cost attachment + CODEOWNERS routing + baseline suppression.' },
  { n: 6, title: 'Live Cardinality Feedback Loop', stat: '8 backends',
    body: 'An Enterprise scan can compare each finding with recent cardinality from Prometheus, Datadog, AWS CloudWatch, GCP Cloud Monitoring, Azure Monitor, Grafana Mimir, Grafana Tempo, or SigNoz. Every provider stays off until the organization enables it.' },
];

export function LayerDiagram() {
  return (
    <ol className='relative ml-2 space-y-6 border-l-0'>
      <span aria-hidden className='mg-layer-rail pointer-events-none absolute left-[15px] top-3 bottom-3 w-px bg-border/60' />
      {LAYERS.map((l) => (
        <li key={l.n} className='relative grid grid-cols-[32px_1fr] gap-4'>
          <span
            aria-label={`Layer ${l.n}`}
            className='relative z-10 flex h-8 w-8 items-center justify-center rounded-full border border-primary/40 bg-background font-mono text-xs font-semibold text-primary'
          >
            {l.n}
          </span>
          <div className='rounded-xl border border-border/50 bg-card/30 p-4'>
            <div className='flex flex-wrap items-baseline justify-between gap-2'>
              <h3 className='text-base font-semibold'>{l.title}</h3>
              <span className='rounded-full border border-border/60 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary/80'>{l.stat}</span>
            </div>
            <p className='mt-2 text-sm leading-relaxed text-muted-foreground'>{l.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
