'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import { XRAY_SAMPLES, getXraySample, type XraySampleLang } from '@/lib/marketing/xray-samples';
import { emitMarketingEvent } from '@/lib/marketing/analytics';

const LANG_ORDER: XraySampleLang[] = [
  'go',
  'py',
  'ts',
  'java',
  'cs',
  'rs',
  'js',
  'rb',
  'php',
  'cpp',
  'scala',
  'swift',
  'dart',
  'ex',
  'lua',
  'kt',
  'groovy',
  'hcl',
  'sh',
  'sql',
  'json',
  'yaml',
];

const LANG_SET: ReadonlySet<XraySampleLang> = new Set(LANG_ORDER);

const SEVERITY_STRIP = [
  { key: 'CRITICAL', count: 0, color: 'var(--mg-muted-fg)' }, // dimmed — "caught before prod"
  { key: 'HIGH', count: 5, color: 'var(--mg-danger)' },
  { key: 'MEDIUM', count: 15, color: 'var(--mg-warn)' },
  { key: 'LOW', count: 18, color: 'var(--mg-info)' },
  { key: 'INFO', count: 178, color: 'var(--mg-muted-fg)' },
];

function parseLang(raw: string | null): XraySampleLang {
  if (raw && LANG_SET.has(raw as XraySampleLang)) return raw as XraySampleLang;
  return 'go';
}

export function HeroXray() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Audit batch rank=16 — server-rendered HTML must be identical regardless
  // of `?lang=` so React does not see a hydration mismatch. SSR has no
  // searchParams; initialize to the canonical default ('go') and sync from
  // the URL in an effect that runs only client-side.
  const [active, setActive] = useState<XraySampleLang>('go');
  // Read ?lang= once on mount (client-only, so SSR keeps the canonical default
  // 'go' and hydration sees the same value). Re-running on every searchParams
  // change races with selectLang's router.replace and resets state back to 'go'
  // mid-click — see hero-xray.test.tsx "clicking Python swaps the visible code
  // surface" + ArrowRight cases, which fail without this one-shot semantics.
  // Empty deps: one-shot URL→state sync on mount only. The project's
  // ESLint config (apps/frontend/.eslintrc.cjs) doesn't load the
  // react-hooks plugin, so the missing-deps lint isn't actually enforced
  // here — and a dynamic disable directive referencing the rule fails
  // the Next.js build (#203-style BLOCK on unknown-rule disable).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lang = parseLang(params.get('lang'));
    if (lang !== 'go') setActive(lang);
  }, []);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const node = panelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { threshold: 0.1 },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, []);

  const selectLang = useCallback(
    (lang: XraySampleLang) => {
      setActive(lang);
      const params = new URLSearchParams(searchParams.toString());
      params.set('lang', lang);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
      emitMarketingEvent('hero_xray_tab_switch', { lang });
    },
    [pathname, router, searchParams],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = LANG_ORDER.indexOf(active);
    const next =
      e.key === 'ArrowRight'
        ? (i + 1) % LANG_ORDER.length
        : (i - 1 + LANG_ORDER.length) % LANG_ORDER.length;
    selectLang(LANG_ORDER[next]);
  };

  const sample = getXraySample(active);
  const lines = sample.code.split('\n');

  return (
    <div className="relative" ref={panelRef}>
      {/* Eyebrow — small terminal-style label above the IDE pane. */}
      <div
        data-testid="hero-xray-eyebrow"
        className="mb-3 flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-slate-400"
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 hero-xray-pulse"
        />
        <span>Pick a language. Trace the label before it becomes a bill.</span>
      </div>
      <div className="overflow-hidden rounded-2xl border border-border bg-[#0a0e14] shadow-2xl">
        <div
          role="tablist"
          aria-label="Language"
          onKeyDown={onKeyDown}
          className="flex flex-wrap items-center gap-y-0 border-b border-border/60 bg-[#0d1117]"
        >
          {LANG_ORDER.map((lang) => (
            <button
              key={lang}
              type="button"
              role="tab"
              aria-selected={active === lang}
              tabIndex={active === lang ? 0 : -1}
              onClick={() => selectLang(lang)}
              className={`px-3 py-2.5 font-mono text-xs uppercase tracking-wider transition-colors ${
                active === lang
                  ? 'border-b-2 border-[var(--mg-danger)] text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {XRAY_SAMPLES[lang].displayName}
            </button>
          ))}
        </div>
        <div className="w-full bg-[#0d1117] border-b border-border/40 px-5 py-1.5 text-right font-mono text-[10px] text-muted-foreground">
          {sample.filename}
        </div>

        {/* Fixed-height code-panel area: stops the hero from jumping vertically
            when tabs with longer code (cs/rs/kt/ex) become active. Long
            snippets scroll inside <pre> instead of resizing the panel. */}
        <div className="relative h-[360px] overflow-hidden p-5">
          <div
            data-testid="hero-xray-scanlines"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to bottom, rgba(255,255,255,0.012) 0px, rgba(255,255,255,0.012) 1px, transparent 1px, transparent 3px)',
            }}
          />
          <pre
            className="h-full overflow-x-auto overflow-y-auto font-mono text-[11px] leading-6 md:text-[13px]"
            style={{
              maskImage:
                'linear-gradient(to right, black 0, black calc(100% - 32px), transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to right, black 0, black calc(100% - 32px), transparent 100%)',
            }}
          >
            {lines.map((line, i) => {
              const lineNo = i + 1;
              const isHighlight = lineNo === sample.highlightLine;
              return (
                <div
                  key={lineNo}
                  className={`relative flex ${
                    isHighlight
                      ? 'bg-[var(--mg-danger)]/20 ring-1 ring-inset ring-[var(--mg-danger)]/40'
                      : ''
                  }`}
                  data-testid={isHighlight ? 'xray-highlight-line' : undefined}
                >
                  {isHighlight && (
                    <span
                      aria-hidden
                      className={`absolute left-0 top-0 h-full w-[3px] bg-[var(--mg-danger)] ${visible ? 'hero-xray-pulse' : ''}`}
                    />
                  )}
                  <span
                    className={`w-8 shrink-0 select-none pr-2 text-right ${
                      isHighlight ? 'text-[var(--mg-danger)]/80' : 'text-muted-foreground/50'
                    }`}
                  >
                    {lineNo}
                  </span>
                  <code
                    className={
                      isHighlight ? 'flex-1 text-[var(--mg-danger)]' : 'text-foreground'
                    }
                  >
                    {line || ' '}
                  </code>
                </div>
              );
            })}
          </pre>

          <HeroXrayAnnotation sample={sample} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-[#0d1117] px-5 py-3">
          <ul className="flex items-baseline gap-3.5" aria-label="Severity distribution">
            {SEVERITY_STRIP.map((s) => (
              <li
                key={s.key}
                className="flex shrink-0 items-baseline gap-1.5 font-mono text-[10px]"
                data-severity={s.key}
              >
                <span
                  aria-hidden
                  className="h-2 w-2 shrink-0 translate-y-px rounded-full"
                  style={{ background: s.color, boxShadow: `0 0 8px ${s.color}` }}
                />
                <span className="uppercase tracking-wider text-muted-foreground">{s.key}</span>
                <span
                  className="text-[13px] font-bold leading-none tabular-nums"
                  style={{ color: s.color }}
                >
                  {s.count}
                </span>
              </li>
            ))}
          </ul>

          <Link
            href="/sign-up?utm_source=hero_xray"
            className="flex items-center gap-1 rounded-full border border-border/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-[var(--mg-danger)]/50 hover:text-foreground"
          >
            Try with your code <ArrowRight aria-hidden="true" className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </div>
  );
}
