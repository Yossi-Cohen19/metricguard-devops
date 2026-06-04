import { Badge } from '@/components/ui/badge';
import { ScrollReveal } from '@/components/landing/scroll-reveal';
import { getXraySample } from '@/lib/marketing/xray-samples';

const BOUNDED_FIX = [
  'func RecordHTTPRequest(req *http.Request, dur time.Duration) {',
  '    userType := req.Header.Get("X-User-Type") // free|pro|enterprise',
  '    tags := []string{',
  '        "method:" + req.Method,',
  '        "user_type:" + userType,',
  '    }',
  '    statsd.Histogram("api.request.duration", dur.Seconds(), tags, 1)',
  '}',
].join('\n');

export function ProblemSection() {
  const bad = getXraySample('go');
  const badLines = bad.code.split('\n');
  const goodLines = BOUNDED_FIX.split('\n');
  return (
    <section id="problem" className="border-b border-border">
      <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
        <ScrollReveal>
          <div className="text-center">
            <Badge
              variant="outline"
              className="mb-4 border-[var(--mg-danger)]/40 text-[var(--mg-danger)]"
            >
              One Line · $47,000
            </Badge>
            <h2 className="text-3xl font-bold md:text-4xl">
              One line of code.{' '}
              <span className="text-[var(--mg-danger)]">$47,000/month.</span>
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
              The same handler. One token swap turns an unbounded user ID into a bounded plan-tier
              enum and the Datadog bill collapses.
            </p>
          </div>
        </ScrollReveal>
        <ScrollReveal delay={0.1}>
          <div className="mt-12 grid gap-6 md:grid-cols-2">
            <CodePanel
              label="UNBOUNDED"
              tone="danger"
              filename={bad.filename}
              lines={badLines}
              highlight={bad.highlightLine}
              annotation={`≈ $${bad.dollarEstimate.toLocaleString()}/mo Datadog custom metrics`}
            />
            <CodePanel
              label="BOUNDED"
              tone="ok"
              filename={bad.filename}
              lines={goodLines}
              highlight={5}
              annotation="≈ $0 — 3-value enum, finite cardinality"
            />
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}

function CodePanel({
  label,
  tone,
  filename,
  lines,
  highlight,
  annotation,
}: {
  label: 'UNBOUNDED' | 'BOUNDED';
  tone: 'danger' | 'ok';
  filename: string;
  lines: string[];
  highlight: number;
  annotation: string;
}) {
  const accent = tone === 'danger' ? 'var(--mg-danger)' : 'var(--mg-ok)';
  return (
    <div
      className="overflow-hidden rounded-2xl border"
      style={{ borderColor: `color-mix(in oklab, ${accent} 25%, transparent)` }}
    >
      <div className="flex items-center justify-between border-b border-border/50 bg-[#0d1117] px-4 py-2">
        <span className="font-mono text-[11px] text-muted-foreground">{filename}</span>
        <span
          className="font-mono text-[10px] font-bold uppercase tracking-wider"
          style={{ color: accent }}
        >
          {label}
        </span>
      </div>
      <pre className="bg-[#0a0e14] p-5 font-mono text-[12px] leading-6">
        {lines.map((l, i) => {
          const ln = i + 1;
          const hi = ln === highlight;
          return (
            <div
              key={ln}
              className={hi ? 'relative' : ''}
              style={hi ? { background: `color-mix(in oklab, ${accent} 8%, transparent)` } : undefined}
            >
              {hi && (
                <span
                  aria-hidden
                  className="absolute left-0 top-0 h-full w-[3px]"
                  style={{ background: accent }}
                />
              )}
              <span className="mr-3 select-none text-muted-foreground/40">
                {ln.toString().padStart(2, ' ')}
              </span>
              <span style={hi ? { color: accent } : undefined}>{l || ' '}</span>
            </div>
          );
        })}
      </pre>
      <div
        className="border-t border-border/50 bg-[#0d1117] px-4 py-2.5 font-mono text-[11px]"
        style={{ color: accent }}
      >
        {annotation}
      </div>
    </div>
  );
}
