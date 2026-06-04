'use client';
import { useEffect, useRef, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid } from 'recharts';
import { BENCHMARKS, BENCHMARK_META } from '@/app/(public)/docs/_data/benchmarks';
import { DURATION, EASE } from '@/lib/motion';

// DURATION.slow is exported as seconds (0.32); convert to ms for CSS transition.
const SLOW_MS = Math.round(DURATION.slow * 1000);
// EASE.inOutQuart is a cubic-bezier 4-tuple; serialize for CSS.
const EASE_INOUT = `cubic-bezier(${EASE.inOutQuart.join(',')})`;

export function BenchmarkChart() {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setShown(true); io.disconnect(); }
    }, { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const data = BENCHMARKS.map((b) => ({ ...b, label: b.repo }));
  const transition = `transform ${SLOW_MS}ms ${EASE_INOUT}, opacity ${SLOW_MS}ms ${EASE_INOUT}`;

  return (
    <figure
      ref={ref}
      role='img'
      aria-label='Scan time vs repo size across 5 representative OSS repos'
      className={[
        'rounded-xl border border-border/60 bg-card/40 p-5',
        shown ? 'benchmark-chart-glow opacity-100 translate-y-0' : 'opacity-0 translate-y-2',
      ].join(' ')}
      style={{ transition }}
    >
      <div className='h-[280px] w-full'>
        <ResponsiveContainer width='100%' height='100%'>
          <BarChart data={data} layout='vertical' margin={{ top: 8, right: 16, bottom: 8, left: 64 }}>
            <CartesianGrid stroke='hsl(var(--border) / 0.3)' horizontal={false} />
            <XAxis type='number' stroke='hsl(var(--muted-foreground))' tick={{ fontSize: 11 }} unit='s' />
            <YAxis type='category' dataKey='label' stroke='hsl(var(--muted-foreground))' tick={{ fontSize: 12 }} width={120} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted) / 0.2)' }}
              contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', fontSize: 12 }}
              formatter={(v, _n, p) => {
                const payload = (p as { payload?: { repoSizeMB?: number; primaryLanguage?: string } }).payload;
                const sizeMb = payload?.repoSizeMB ?? 0;
                const lang = payload?.primaryLanguage ?? '';
                return [`${v}s  (${sizeMb} MB)`, lang];
              }}
            />
            <Bar dataKey='scanSeconds' fill='hsl(var(--primary))' radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Screen-reader fallback (mirrors severity-donut.client pattern): Recharts
          renders nothing under jsdom (ResponsiveContainer measures to 0×0), so
          a hidden text list exposes the repo / scan-seconds / size data to a11y
          tooling and component tests. */}
      <ul className='sr-only'>
        {data.map((d) => (
          <li key={d.repo}>
            <span>{d.repo}</span>: {d.scanSeconds}s, {d.repoSizeMB} MB ({d.primaryLanguage})
          </li>
        ))}
      </ul>
      <figcaption className='mt-3 font-mono text-[11px] uppercase tracking-wider text-muted-foreground/70'>
        Benchmarked on MetricGuard {BENCHMARK_META.cliVersion} / {BENCHMARK_META.hardware} / {BENCHMARK_META.cores} cores / {BENCHMARK_META.benchmarkedOn}
      </figcaption>
    </figure>
  );
}
