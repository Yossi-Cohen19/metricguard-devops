'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, MousePointerClick, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import { XRAY_SAMPLES, getXraySample, type XraySampleLang } from '@/lib/marketing/xray-samples';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import { DURATION, EASE } from '@/lib/motion';
import { useXrayTraceSequence } from './hero-xray/use-xray-trace-sequence';
import { useXraySnapshotMode } from './hero-xray/use-xray-snapshot-mode';
import { XrayPhaseContext, XrayReducedMotionContext } from './hero-xray/xray-trace-context';
import { XrayTraceConnector } from './hero-xray/xray-trace-connector';

export type XrayOverlaySection = 'why' | 'fix' | null;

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
  { key: 'CRITICAL', count: 22, color: '#fca5a5' },
  { key: 'HIGH', count: 0, color: '#94a3b8' },
  { key: 'MEDIUM', count: 0, color: '#94a3b8' },
  { key: 'LOW', count: 0, color: '#94a3b8' },
  { key: 'INFO', count: 0, color: '#94a3b8' },
];

function parseLang(raw: string | null): XraySampleLang {
  if (raw && LANG_SET.has(raw as XraySampleLang)) return raw as XraySampleLang;
  return 'go';
}

export function HeroXray() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [active, setActive] = useState<XraySampleLang>('go');
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const lang = parseLang(params.get('lang'));
    if (lang !== 'go') setActive(lang);
  }, []);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(true);

  // Why-is-risky / Remediation popover state lives at the parent so the
  // overlay can render as a sibling of the code+annotation grid and cover
  // the full IDE area (instead of being clipped inside the annotation
  // column). Tab switches auto-close the overlay so users don't carry it
  // across language tabs.
  const [overlay, setOverlay] = useState<XrayOverlaySection>(null);

  // Trace sequence — drives the source → param → sink pulse, the CRITICAL
  // badge highlight, and the cost count-up via XrayPhaseContext below.
  const reducedMotionRaw = useReducedMotion() ?? false;
  const snapshot = useXraySnapshotMode();
  const reducedMotion = reducedMotionRaw || snapshot;
  const { phase } = useXrayTraceSequence({ reducedMotion, visible, key: active });
  const sourceLineRef = useRef<HTMLDivElement | null>(null);
  const sinkRef = useRef<HTMLElement | null>(null);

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
      setOverlay(null);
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
    <XrayReducedMotionContext.Provider value={reducedMotion}>
    <XrayPhaseContext.Provider value={phase}>
    <div className="dark relative" ref={panelRef} data-testid="hero-xray">
      {/* Eyebrow — glassmorphism pill with MousePointerClick icon. Sits
          above the IDE card so the eye finds an interaction cue before
          parsing the demo. */}
      <div className="mb-4">
        <span
          data-testid="hero-xray-eyebrow"
          className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 backdrop-blur-sm"
        >
          <MousePointerClick
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 text-emerald-400/80"
          />
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
            Pick a language. Trace the label before it becomes a bill.
          </span>
        </span>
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
                  ? 'border-b-2 border-red-300 text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {XRAY_SAMPLES[lang].displayName}
            </button>
          ))}
        </div>
        <div className="w-full border-b border-border/40 bg-[#0d1117] px-5 py-1.5 text-right font-mono text-[10px] text-muted-foreground">
          {sample.filename}
        </div>

        {/* IDE area — fixed 360px height. Inside: a 2-col grid (code 1fr +
            annotation 300px) so the annotation card no longer sits
            absolutely on top of the code (which was clipping long lines).
            Overlay popover renders as the grid's sibling at z-30 so it can
            cover BOTH columns when open. */}
        <div className="relative h-[360px]">
          <div className="grid h-full grid-cols-1 gap-0 lg:grid-cols-[minmax(0,1fr)_300px]">
            {/* Code column */}
            <div className="relative overflow-hidden border-b border-border/40 p-5 lg:border-b-0 lg:border-r">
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
                className="h-full overflow-x-auto overflow-y-auto rounded-sm font-mono text-[10px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 md:text-[11.5px] md:leading-[1.45]"
                tabIndex={0}
                aria-label={`${sample.displayName} finding code`}
              >
                {lines.map((line, i) => {
                  const lineNo = i + 1;
                  const isHighlight = lineNo === sample.highlightLine;
                  return (
                    <div
                      key={lineNo}
                      ref={isHighlight ? sourceLineRef : undefined}
                      data-trace-line={isHighlight ? 'source' : undefined}
                      data-trace-state={isHighlight ? phase : undefined}
                      className={`relative flex ${
                        isHighlight
                          ? 'bg-red-400/20 ring-1 ring-inset ring-red-300/50'
                          : ''
                      }`}
                      data-testid={isHighlight ? 'xray-highlight-line' : undefined}
                    >
                      {isHighlight && (
                        <span
                          aria-hidden
                          className={`absolute left-0 top-0 h-full w-[3px] bg-red-300 ${visible ? 'hero-xray-pulse' : ''}`}
                        />
                      )}
                      <span
                        className={`w-8 shrink-0 select-none pr-2 text-right ${
                          isHighlight ? 'text-red-400' : 'text-muted-foreground/50'
                        }`}
                      >
                        {lineNo}
                      </span>
                      <code
                        className={
                          isHighlight
                            ? 'flex-1 font-semibold text-red-300'
                            : 'text-foreground'
                        }
                      >
                        {line || ' '}
                      </code>
                    </div>
                  );
                })}
              </pre>
            </div>

            {/* Annotation column */}
            <HeroXrayAnnotation
              sample={sample}
              activeOverlay={overlay}
              onOpenOverlay={(section) => setOverlay(section)}
              sinkRef={sinkRef}
            />
          </div>

          <XrayTraceConnector sourceRef={sourceLineRef} sinkRef={sinkRef} />

          {/* Why / Remediation overlay — covers the full IDE area when
              triggered so the content has room to breathe. Click the close
              button or re-click the originating toggle to dismiss. */}
          {overlay && (
            <XrayExpansionOverlay
              section={overlay}
              sample={sample}
              onClose={() => setOverlay(null)}
            />
          )}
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
            className="flex items-center gap-1 rounded-full border border-border/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-red-300/50 hover:text-foreground"
          >
            Try with your code <ArrowRight aria-hidden="true" className="h-3 w-3" />
          </Link>
        </div>
      </div>
    </div>
    </XrayPhaseContext.Provider>
    </XrayReducedMotionContext.Provider>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Overlay panel — full-IDE-area pop-up for the long "Why is this risky?" and
// "Remediation" content. Lives inside HeroXray (not HeroXrayAnnotation) so it
// can render OUTSIDE the annotation column and cover the entire X-Ray code +
// annotation grid area, instead of being clipped by the annotation column's
// narrow width.
// ─────────────────────────────────────────────────────────────────────────────
function XrayExpansionOverlay({
  section,
  sample,
  onClose,
}: {
  section: Exclude<XrayOverlaySection, null>;
  sample: ReturnType<typeof getXraySample>;
  onClose: () => void;
}) {
  return (
    <motion.div
      data-testid={
        section === 'why' ? 'xray-overlay-why' : 'xray-overlay-fix'
      }
      role="dialog"
      aria-modal="false"
      aria-label={section === 'why' ? 'Why is this risky?' : 'Remediation — bound the label'}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.base, ease: EASE.outQuart }}
      className="absolute inset-3 z-30 flex flex-col rounded-xl border border-border bg-[#0a0e14] p-4 shadow-[0_24px_72px_-12px_rgba(0,0,0,0.85)] ring-1 ring-inset ring-white/5"
    >
      <div className="flex items-center justify-between border-b border-border/40 pb-2.5">
        <h3 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-foreground">
          {section === 'why' ? (
            <span className="text-sky-300">Why is this risky?</span>
          ) : (
            <span className="text-emerald-300">Remediation — bound the label</span>
          )}
          <span className="rounded-sm bg-card/60 px-1.5 py-0.5 text-[9px] text-muted-foreground">
            {sample.ruleId}
          </span>
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-md p-1 text-muted-foreground hover:bg-card/60 hover:text-foreground"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pt-3">
        {section === 'why' ? (
          <p
            data-testid="xray-why-risky-body"
            className="font-mono text-[12.5px] leading-relaxed text-muted-foreground"
          >
            {sample.whyRisky}
          </p>
        ) : (
          <div data-testid="xray-remediation-body" className="space-y-3">
            <p className="text-[12px] leading-relaxed text-emerald-200">
              {sample.remediation.subtitle}
            </p>
            <div className="space-y-1 rounded-md border border-emerald-500/20 bg-emerald-500/[0.03] p-3 font-mono text-[11.5px]">
              {sample.remediation.codeBefore.map((line, index) => (
                <div
                  key={`before-${index}-${line}`}
                  className="flex min-w-0 overflow-x-auto whitespace-pre"
                >
                  <span
                    aria-label="Risky code context"
                    className="mr-1 select-none text-red-300"
                  >
                    !
                  </span>
                  <code className="text-red-300">{line}</code>
                </div>
              ))}
              {sample.remediation.codeAfter.map((line, index) => (
                <div
                  key={`after-${index}-${line}`}
                  className="flex min-w-0 overflow-x-auto whitespace-pre"
                >
                  <span
                    aria-label="Example bounded alternative"
                    className="mr-1 select-none text-emerald-400"
                  >
                    &gt;
                  </span>
                  <code className="text-emerald-300">{line}</code>
                </div>
              ))}
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {sample.remediation.explanation}
            </p>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-border/40 pt-2.5 text-[10px] text-muted-foreground">
        <span className="font-mono uppercase tracking-wider">
          Cost basis ·{' '}
          <span className="text-foreground">{sample.vendor}</span>
          {' · '}
          <span className="text-foreground">{sample.labelKind}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-border/40 px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          Back
        </button>
      </div>
    </motion.div>
  );
}
