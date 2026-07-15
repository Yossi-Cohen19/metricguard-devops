'use client';

import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, MousePointerClick, X } from 'lucide-react';
import { motion } from 'motion/react';
import { HeroXrayAnnotation } from '@/components/landing/hero-xray-annotation.client';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { XRAY_SAMPLES, getXraySample, type XraySampleLang } from '@/lib/marketing/xray-samples';
import { DURATION, EASE } from '@/lib/motion';
import { getContextWindow } from './hero-xray/context-window';
import { useXrayTraceSequence } from './hero-xray/use-xray-trace-sequence';
import { useXraySnapshotMode } from './hero-xray/use-xray-snapshot-mode';
import {
  XrayPhaseContext,
  XrayReducedMotionContext,
  useXrayReducedMotion,
} from './hero-xray/xray-trace-context';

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
const PRIMARY_LANGS = ['go', 'py', 'ts', 'java', 'cs', 'rs'] as const satisfies readonly XraySampleLang[];
type PrimaryLang = (typeof PRIMARY_LANGS)[number];
const PRIMARY_TAB_LABEL: Record<PrimaryLang, string> = {
  go: 'Go',
  py: 'Python',
  ts: 'TypeScript',
  java: 'Java',
  cs: 'C#',
  rs: 'Rust',
};
const PRIMARY_LANG_SET: ReadonlySet<XraySampleLang> = new Set(PRIMARY_LANGS);
const SECONDARY_LANGS = LANG_ORDER.filter((lang) => !PRIMARY_LANG_SET.has(lang));

function parseLang(raw: string | null): XraySampleLang {
  if (raw && LANG_SET.has(raw as XraySampleLang)) return raw as XraySampleLang;
  return 'go';
}

interface HeroXrayProps {
  initialSnapshot?: boolean;
  initialLang?: string;
}

export function HeroXray({ initialSnapshot = false, initialLang }: HeroXrayProps = {}) {
  const [active, setActive] = useState<XraySampleLang>(() => parseLang(initialLang ?? null));
  const [moreLanguagesTabStop, setMoreLanguagesTabStop] = useState<XraySampleLang>(
    SECONDARY_LANGS[0],
  );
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
  const [mobileSheet, setMobileSheet] = useState<Exclude<XrayOverlaySection, null> | null>(null);
  const mobileSheetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileSheetOpenRef = useRef(false);
  const breakpointSheetCloseRef = useRef(false);
  const desktopActiveTabRef = useRef<HTMLButtonElement | null>(null);
  const primaryTabRefs = useRef<Partial<Record<PrimaryLang, HTMLButtonElement | null>>>({});
  const codeScrollRef = useRef<HTMLPreElement | null>(null);

  // Trace sequence — drives the source → param → sink pulse, the CRITICAL
  // badge highlight, and the cost count-up via XrayPhaseContext below.
  const [reducedMotionMedia, setReducedMotionMedia] = useState(false);
  const [motionPreferenceReady, setMotionPreferenceReady] = useState(false);
  useLayoutEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      setMotionPreferenceReady(true);
      return;
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncPreference = () => {
      setReducedMotionMedia(query.matches);
      setMotionPreferenceReady(true);
    };
    syncPreference();
    query.addEventListener('change', syncPreference);
    return () => query.removeEventListener('change', syncPreference);
  }, []);
  const snapshot = useXraySnapshotMode();
  // Keep the server and first hydration render identical. Client-only motion
  // preferences then settle the trace in the first post-hydration update.
  const reducedMotion =
    initialSnapshot || snapshot || (motionPreferenceReady && reducedMotionMedia);
  const { phase } = useXrayTraceSequence({ reducedMotion, visible, key: active });
  const desktopOutcomeRevealed = phase === 'critical_lit' || phase === 'cost_counted';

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

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const desktopQuery = window.matchMedia('(min-width: 1024px)');
    const closeMismatchedSurface = (event: MediaQueryListEvent) => {
      if (event.matches) {
        if (mobileSheetOpenRef.current) {
          breakpointSheetCloseRef.current = true;
          mobileSheetOpenRef.current = false;
          setMobileSheet(null);
        }
        return;
      }
      setOverlay(null);
    };
    desktopQuery.addEventListener('change', closeMismatchedSurface);
    return () => desktopQuery.removeEventListener('change', closeMismatchedSurface);
  }, []);

  const selectLang = useCallback(
    (lang: XraySampleLang) => {
      // Each sample should open at its first column. Without this reset, the
      // horizontal position from a longer sample carries across languages and
      // makes the next finding look clipped at the left edge.
      if (codeScrollRef.current) codeScrollRef.current.scrollLeft = 0;
      // The code, trace, and annotation panes are substantial. They are a
      // non-urgent preview update, so let the browser paint the tab interaction
      // before React renders the selected sample.
      startTransition(() => setActive(lang));
      setOverlay(null);
      mobileSheetOpenRef.current = false;
      setMobileSheet(null);
      // This state is local to the interactive proof. A Next router replace
      // performs an unnecessary RSC navigation for every tab click and makes
      // the interaction wait on the server. Preserve the current history state
      // while updating the shareable/reload-safe URL entirely in the browser.
      const url = new URL(window.location.href);
      url.searchParams.set('lang', lang);
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    },
    [],
  );

  const onPrimaryKeyDown = (e: React.KeyboardEvent, current: PrimaryLang) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const currentIndex = PRIMARY_LANGS.indexOf(current);
    let next: PrimaryLang;
    if (e.key === 'Home') next = PRIMARY_LANGS[0];
    else if (e.key === 'End') next = PRIMARY_LANGS[PRIMARY_LANGS.length - 1];
    else if (e.key === 'ArrowRight') {
      next = PRIMARY_LANGS[(currentIndex + 1) % PRIMARY_LANGS.length];
    } else {
      next = PRIMARY_LANGS[(currentIndex - 1 + PRIMARY_LANGS.length) % PRIMARY_LANGS.length];
    }
    primaryTabRefs.current[next]?.focus();
    selectLang(next);
  };

  const sample = getXraySample(active);
  const lines = sample.code.split('\n');
  const contextWindow = getContextWindow(sample.code, sample.highlightLine);
  const mobileLineNumbers = new Set(contextWindow.lines.map((line) => line.lineNumber));
  const sourceHop = sample.taintHops.find((hop) => hop.role === 'source');
  const sinkHop = sample.taintHops.find((hop) => hop.role === 'sink');
  const activeIsSecondary = !PRIMARY_LANG_SET.has(active);
  const desktopTabStop: PrimaryLang = activeIsSecondary ? 'go' : (active as PrimaryLang);

  const openMobileSheet = (
    section: Exclude<XrayOverlaySection, null>,
    trigger: HTMLButtonElement,
  ) => {
    mobileSheetTriggerRef.current = trigger;
    mobileSheetOpenRef.current = true;
    setMobileSheet(section);
  };

  const closeOverlayAndRestoreFocus = useCallback(() => {
    const section = overlay;
    setOverlay(null);
    if (!section) return;
    window.requestAnimationFrame(() => {
      const triggerTestId = section === 'why' ? 'xray-why-risky-toggle' : 'xray-remediation-toggle';
      panelRef.current
        ?.querySelector<HTMLButtonElement>(`[data-testid="${triggerTestId}"]`)
        ?.focus();
    });
  }, [overlay]);

  useEffect(() => {
    if (!overlay) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeOverlayAndRestoreFocus();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [closeOverlayAndRestoreFocus, overlay]);

  return (
    <XrayReducedMotionContext.Provider value={reducedMotion}>
    <XrayPhaseContext.Provider value={phase}>
    <div
      className="dark relative"
      ref={panelRef}
      data-testid="hero-xray"
      data-motion-preference-ready={motionPreferenceReady ? 'true' : 'false'}
    >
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
            className="h-3.5 w-3.5 shrink-0 text-sky-300/70"
          />
          <span className="font-mono text-xs font-medium uppercase tracking-wider text-slate-300">
            Pick a language. Trace the label before it becomes a bill.
          </span>
        </span>
      </div>
      <div className="overflow-hidden rounded-2xl border border-border bg-[#0a0e14] shadow-2xl">
        <div
          className="border-b border-border/60 bg-[#0d1117] p-3 lg:hidden"
          data-testid="xray-mobile-language-control"
        >
          <label
            htmlFor="hero-xray-language"
            className="mb-1.5 block font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
          >
            Language
          </label>
          <select
            id="hero-xray-language"
            value={active}
            onChange={(event) => selectLang(parseLang(event.target.value))}
            className="min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            {LANG_ORDER.map((lang) => (
              <option key={lang} value={lang}>
                {XRAY_SAMPLES[lang].displayName}
              </option>
            ))}
          </select>
        </div>
        <div
          className="hidden items-stretch border-b border-border/60 bg-[#0d1117] lg:flex"
          data-testid="xray-desktop-language-nav"
        >
          <div role="tablist" aria-label="Primary languages" className="flex min-w-0 flex-1">
            {PRIMARY_LANGS.map((lang) => (
              <button
                key={lang}
                type="button"
                role="tab"
                data-lang={lang}
                aria-selected={active === lang}
                tabIndex={desktopTabStop === lang ? 0 : -1}
                ref={(node) => {
                  primaryTabRefs.current[lang] = node;
                  if (desktopTabStop === lang) desktopActiveTabRef.current = node;
                }}
                onClick={() => selectLang(lang)}
                onKeyDown={(event) => onPrimaryKeyDown(event, lang)}
                className={`shrink-0 whitespace-nowrap px-2 py-2.5 font-mono text-[11px] uppercase tracking-wide transition-colors 2xl:px-3 2xl:text-xs 2xl:tracking-wider ${
                  active === lang
                    ? 'border-b-2 border-red-300 text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {PRIMARY_TAB_LABEL[lang]}
              </button>
            ))}
          </div>
          <div
            className="flex shrink-0 items-center border-l border-border/40 px-2"
            data-testid="xray-more-languages-wrapper"
          >
            <SelectPrimitive.Root
              value={activeIsSecondary ? active : ''}
              onOpenChange={(open) => {
                if (open) {
                  setMoreLanguagesTabStop(
                    activeIsSecondary ? active : SECONDARY_LANGS[0],
                  );
                }
              }}
              onValueChange={(value) => {
                const lang = value as XraySampleLang;
                if (SECONDARY_LANGS.includes(lang)) selectLang(lang);
              }}
            >
              <SelectPrimitive.Trigger
                id="hero-xray-more-languages"
                aria-label="More languages"
                data-secondary-active={activeIsSecondary ? 'true' : 'false'}
                className={`group inline-flex min-h-9 w-[148px] items-center justify-between gap-2 whitespace-nowrap rounded-md border px-2.5 py-1 font-mono text-[11px] transition-[border-color,background-color,color] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1117] motion-reduce:transition-none 2xl:w-[160px] ${
                  activeIsSecondary
                    ? 'border-sky-300/60 bg-sky-400/[0.09] text-sky-100'
                    : 'border-white/15 bg-white/[0.025] text-slate-300 hover:border-sky-300/40 hover:bg-sky-400/[0.06] hover:text-slate-100'
                }`}
              >
                <SelectPrimitive.Value placeholder="More languages" />
                <SelectPrimitive.Icon asChild>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-sky-300/70 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                  />
                </SelectPrimitive.Icon>
              </SelectPrimitive.Trigger>
              <SelectPrimitive.Portal>
                <SelectPrimitive.Content
                  position="popper"
                  align="end"
                  sideOffset={6}
                  collisionPadding={12}
                  data-testid="xray-more-languages-content"
                  className="z-[90] min-w-[10rem] overflow-hidden rounded-lg border border-sky-400/25 bg-[#0b111a] text-slate-100 shadow-[0_18px_50px_rgba(0,0,0,0.55)]"
                >
                  <SelectPrimitive.Viewport className="max-h-[min(20rem,var(--radix-select-content-available-height))] overflow-y-auto p-1.5">
                    {SECONDARY_LANGS.map((lang) => (
                      <SelectPrimitive.Item
                        key={lang}
                        value={lang}
                        data-lang={lang}
                        tabIndex={lang === moreLanguagesTabStop ? 0 : -1}
                        onFocus={() => setMoreLanguagesTabStop(lang)}
                        className="relative flex min-h-9 cursor-default select-none items-center rounded-md py-2 pl-8 pr-3 font-mono text-xs text-slate-200 outline-none data-[highlighted]:bg-sky-400/[0.12] data-[highlighted]:text-sky-100 data-[state=checked]:bg-sky-400/[0.08] data-[state=checked]:text-sky-200"
                      >
                        <span className="absolute left-2.5 inline-flex h-4 w-4 items-center justify-center text-sky-300">
                          <SelectPrimitive.ItemIndicator>
                            <Check aria-hidden="true" className="h-3.5 w-3.5" />
                          </SelectPrimitive.ItemIndicator>
                        </span>
                        <SelectPrimitive.ItemText>
                          {XRAY_SAMPLES[lang].displayName}
                        </SelectPrimitive.ItemText>
                      </SelectPrimitive.Item>
                    ))}
                  </SelectPrimitive.Viewport>
                </SelectPrimitive.Content>
              </SelectPrimitive.Portal>
            </SelectPrimitive.Root>
          </div>
        </div>
        <div className="w-full border-b border-border/40 bg-[#0d1117] px-5 py-1.5 text-right font-mono text-[10px] text-muted-foreground">
          {sample.filename}
        </div>

        {/* Mobile uses natural height; desktop preserves the fixed-height IDE
            and two-column code + annotation surface. */}
        <div className="relative lg:h-[360px]" data-testid="xray-ide">
          <div className="grid grid-cols-1 gap-0 lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_300px]">
            {/* Code column */}
            <div
              className="relative overflow-visible border-b border-border/40 p-5 lg:min-h-0 lg:overflow-hidden lg:border-b-0 lg:border-r"
              data-testid="xray-code-pane"
            >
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
                ref={codeScrollRef}
                data-testid="xray-code"
                className="overflow-visible whitespace-pre-wrap break-words rounded-sm font-mono text-[10px] leading-5 [overflow-wrap:anywhere] outline-none focus-visible:ring-2 focus-visible:ring-sky-400 md:text-[11.5px] md:leading-[1.45] lg:h-full lg:overflow-x-auto lg:overflow-y-auto lg:whitespace-pre lg:break-normal lg:[overflow-wrap:normal]"
                tabIndex={0}
                aria-label={`${sample.displayName} finding code`}
              >
                {contextWindow.hasLeadingEllipsis && (
                  <div
                    aria-hidden="true"
                    data-testid="xray-context-leading-ellipsis"
                    className="flex text-muted-foreground/70 lg:hidden"
                  >
                    <span className="w-8 shrink-0 pr-2 text-right">…</span>
                    <span>…</span>
                  </div>
                )}
                {lines.map((line, i) => {
                  const lineNo = i + 1;
                  const isHighlight = lineNo === sample.highlightLine;
                  const isInMobileWindow = mobileLineNumbers.has(lineNo);
                  return (
                    <div
                      key={lineNo}
                      data-line-number={lineNo}
                      data-trace-line={isHighlight ? 'source' : undefined}
                      data-trace-state={isHighlight ? phase : undefined}
                      className={`relative lg:w-max lg:min-w-full ${isInMobileWindow ? 'flex' : 'hidden lg:flex'} ${
                        isHighlight
                          ? 'bg-red-400/20 ring-1 ring-inset ring-red-300/50'
                          : ''
                      }`}
                      data-testid={isHighlight ? 'xray-highlight-line' : undefined}
                    >
                      {isHighlight && (
                        <span
                          aria-hidden
                          className={`absolute left-0 top-0 h-full w-[3px] bg-red-300 ${phase === 'pulse_source' && !reducedMotion ? 'hero-xray-pulse' : ''}`}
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
                        className={`min-w-0 flex-1 ${
                          isHighlight
                            ? 'font-semibold text-red-300'
                            : 'text-foreground'
                        }`}
                      >
                        {line}
                      </code>
                    </div>
                  );
                })}
                {contextWindow.hasTrailingEllipsis && (
                  <div
                    aria-hidden="true"
                    data-testid="xray-context-trailing-ellipsis"
                    className="flex text-muted-foreground/70 lg:hidden"
                  >
                    <span className="w-8 shrink-0 pr-2 text-right">…</span>
                    <span>…</span>
                  </div>
                )}
              </pre>
            </div>

            {/* Desktop annotation column remains the existing implementation. */}
            <div
              className="hidden lg:block lg:h-full lg:min-h-0"
              data-testid="xray-annotation-pane"
            >
              <HeroXrayAnnotation
                sample={sample}
                activeOverlay={overlay}
                onOpenOverlay={(section) => setOverlay(section)}
              />
            </div>

            <div
              className="space-y-4 border-b border-border/40 p-4 lg:hidden"
              data-testid="xray-mobile-summary"
            >
              <dl className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/50 bg-card/30 p-3">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Source
                  </dt>
                  <dd
                    className="mt-1 flex flex-col gap-1 break-words text-sm text-foreground [overflow-wrap:anywhere]"
                    data-testid="xray-mobile-source"
                  >
                    {sourceHop ? (
                      <>
                        <span>{sourceHop.symbol}</span>
                        <span
                          className="font-mono text-[10px] tabular-nums text-muted-foreground"
                          data-testid="xray-mobile-source-location"
                        >
                          {sourceHop.file}:{sourceHop.line}
                        </span>
                      </>
                    ) : (
                      'Not separately resolved in this example.'
                    )}
                  </dd>
                </div>
                <div className="rounded-lg border border-border/50 bg-card/30 p-3">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Sink
                  </dt>
                  <dd
                    className="mt-1 flex flex-col gap-1 break-words text-sm text-foreground [overflow-wrap:anywhere]"
                    data-testid="xray-mobile-sink"
                  >
                    {sinkHop ? (
                      <>
                        <span>{sinkHop.symbol}</span>
                        <span
                          className="font-mono text-[10px] tabular-nums text-muted-foreground"
                          data-testid="xray-mobile-sink-location"
                        >
                          {sinkHop.file}:{sinkHop.line}
                        </span>
                      </>
                    ) : (
                      'Not separately resolved in this example.'
                    )}
                  </dd>
                </div>
                <div
                  className="rounded-lg border border-red-300/30 bg-red-400/[0.06] p-3"
                  data-testid="xray-mobile-verdict-card"
                >
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Verdict
                  </dt>
                  <dd
                    className="mt-1 font-mono text-sm font-semibold text-red-300"
                    data-testid="xray-mobile-verdict"
                  >
                    CRITICAL · UNBOUNDED
                  </dd>
                </div>
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.05] p-3">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Proof
                  </dt>
                  <dd
                    className="mt-1 break-words font-mono text-sm text-emerald-300 [overflow-wrap:anywhere]"
                    data-testid="xray-mobile-proof"
                  >
                    Static trace · {sample.ruleId}
                  </dd>
                </div>
              </dl>

              <ol
                aria-label="Source to sink trace"
                className="flex flex-col gap-2"
                data-testid="xray-mobile-trace"
              >
                {sample.taintHops.map((hop) => (
                  <li
                    key={`${hop.role}-${hop.file}-${hop.line}`}
                    className="flex min-w-0 items-start gap-2 rounded-md border border-border/40 px-3 py-2"
                  >
                    <span className="w-12 shrink-0 pt-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                      {hop.role}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="break-words text-xs text-foreground [overflow-wrap:anywhere]">
                        {hop.symbol}
                      </span>
                      <span
                        className="break-all font-mono text-[10px] tabular-nums text-muted-foreground"
                        data-testid={`xray-mobile-trace-location-${hop.role}`}
                      >
                        {hop.file}:{hop.line}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  className="min-h-11 rounded-md border border-sky-400/40 px-3 py-2 text-sm text-sky-200 hover:bg-sky-400/10"
                  data-testid="xray-mobile-why-button"
                  onClick={(event) => openMobileSheet('why', event.currentTarget)}
                >
                  Why is this risky?
                </button>
                <button
                  type="button"
                  className="min-h-11 rounded-md border border-emerald-500/40 px-3 py-2 text-sm text-emerald-200 hover:bg-emerald-500/10"
                  data-testid="xray-mobile-fix-button"
                  onClick={(event) => openMobileSheet('fix', event.currentTarget)}
                >
                  How to fix
                </button>
              </div>
            </div>
          </div>

          {/* Why / Remediation overlay — covers the full IDE area when
              triggered so the content has room to breathe. Click the close
              button or re-click the originating toggle to dismiss. */}
          {overlay && (
            <XrayExpansionOverlay
              section={overlay}
              sample={sample}
              onClose={closeOverlayAndRestoreFocus}
            />
          )}

          <Sheet
            open={mobileSheet !== null}
            onOpenChange={(open) => {
              if (!open) {
                mobileSheetOpenRef.current = false;
                setMobileSheet(null);
              }
            }}
          >
            <SheetContent
              side="bottom"
              className="lg:hidden"
              data-testid="xray-mobile-sheet"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (breakpointSheetCloseRef.current) {
                  breakpointSheetCloseRef.current = false;
                  mobileSheetTriggerRef.current = null;
                  desktopActiveTabRef.current?.focus();
                  return;
                }
                mobileSheetTriggerRef.current?.focus();
                mobileSheetTriggerRef.current = null;
              }}
            >
              <SheetHeader>
                <SheetTitle>
                  {mobileSheet === 'fix' ? 'How to fix' : 'Why this is risky'}
                </SheetTitle>
                <SheetDescription>
                  {sample.displayName} · {sample.ruleId}
                </SheetDescription>
              </SheetHeader>

              {mobileSheet === 'fix' ? (
                <div className="space-y-4" data-testid="xray-mobile-fix-content">
                  <p className="text-sm leading-relaxed text-emerald-200">
                    {sample.remediation.subtitle}
                  </p>
                  <div className="space-y-3 font-mono text-xs">
                    <div
                      className="space-y-1 rounded-md border border-red-400/20 bg-red-400/[0.04] p-3"
                      data-testid="xray-mobile-fix-before"
                    >
                      {sample.remediation.codeBefore.map((line, index) => (
                        <code
                          key={`mobile-before-${index}-${line}`}
                          className="block whitespace-pre-wrap break-words text-red-300 [overflow-wrap:anywhere]"
                        >
                          {line}
                        </code>
                      ))}
                    </div>
                    <div
                      className="space-y-1 rounded-md border border-emerald-500/20 bg-emerald-500/[0.04] p-3"
                      data-testid="xray-mobile-fix-after"
                    >
                      {sample.remediation.codeAfter.map((line, index) => (
                        <code
                          key={`mobile-after-${index}-${line}`}
                          className="block whitespace-pre-wrap break-words text-emerald-300 [overflow-wrap:anywhere]"
                        >
                          {line}
                        </code>
                      ))}
                    </div>
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {sample.remediation.explanation}
                  </p>
                </div>
              ) : (
                <p
                  className="text-sm leading-relaxed text-muted-foreground"
                  data-testid="xray-mobile-why-content"
                >
                  {sample.whyRisky}
                </p>
              )}
            </SheetContent>
          </Sheet>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-[#0d1117] px-5 py-3"
          data-testid="xray-outcome-rail"
        >
          <div className="min-w-0 lg:hidden">
            <div
              className="font-mono text-xs font-semibold text-red-300"
              data-testid="xray-mobile-outcome"
            >
              CRITICAL · UNBOUNDED
            </div>
          </div>

          <div
            className="hidden min-w-0 font-mono text-xs font-semibold text-red-300 transition-opacity lg:block"
            data-testid="xray-desktop-outcome"
            data-trace-state={phase}
            data-revealed={desktopOutcomeRevealed ? 'true' : 'false'}
            style={{
              visibility: desktopOutcomeRevealed ? 'visible' : 'hidden',
              opacity: desktopOutcomeRevealed ? 1 : 0,
              transitionDuration: reducedMotion ? '0ms' : undefined,
            }}
          >
            CRITICAL · UNBOUNDED
          </div>

          <Link
            href="/sign-up?utm_source=hero_xray"
            className="flex min-h-11 w-full items-center justify-center gap-1 rounded-full border border-border/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-red-300/50 hover:text-foreground lg:w-auto"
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
  const reducedMotion = useXrayReducedMotion();
  const overlayId = section === 'why' ? 'xray-overlay-why' : 'xray-overlay-fix';
  return (
    <motion.div
      id={overlayId}
      data-testid={
        overlayId
      }
      role="dialog"
      aria-modal="false"
      aria-label={section === 'why' ? 'Why is this risky?' : 'Remediation — bound the label'}
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : DURATION.base, ease: EASE.outQuart }}
      className="absolute inset-3 z-30 flex flex-col rounded-xl border border-border bg-[#0a0e14] p-4 shadow-[0_24px_72px_-12px_rgba(0,0,0,0.85)] ring-1 ring-inset ring-white/5"
    >
      <div className="flex items-center justify-between border-b border-border/40 pb-2.5">
        <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-foreground">
          {section === 'why' ? (
            <span className="text-sky-300">Why is this risky?</span>
          ) : (
            <span className="text-emerald-300">Remediation — bound the label</span>
          )}
          <span className="rounded-sm bg-card/60 px-1.5 py-0.5 text-[9px] text-muted-foreground">
            {sample.ruleId}
          </span>
        </h2>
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
