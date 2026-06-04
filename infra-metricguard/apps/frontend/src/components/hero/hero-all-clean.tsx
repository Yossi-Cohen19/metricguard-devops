import { ShieldCheck } from "lucide-react";
import { HeroAllCleanPreview } from "@/components/hero/hero-all-clean-preview.client";

export function HeroAllClean({
  savedThisQuarter,
  lastScanRelative,
}: {
  savedThisQuarter: number;
  lastScanRelative: string;
}) {
  return (
    <article
      data-hero-variant="all-clean"
      data-testid="hero-region"
      aria-label="No high-risk findings hero"
      className="relative w-full min-h-[240px] sm:min-h-[400px] grid grid-cols-1 lg:grid-cols-[3fr_2fr] gap-6 rounded-2xl border border-emerald-900/60 bg-gradient-to-br from-emerald-950/40 to-neutral-950 p-6 md:p-8"
    >
      {/* LEFT cell — greeted state + sample-data toggle */}
      <section
        aria-label="Empty-state greeting"
        className="flex flex-col items-start gap-3"
      >
        <ShieldCheck className="h-12 w-12 text-emerald-400" aria-hidden="true" />
        <h2 className="text-2xl font-bold text-emerald-300 md:text-3xl">
          Looks clean! Your last scan found 0 high-risk findings.
        </h2>
        <p className="text-sm text-neutral-400">Last scan: {lastScanRelative}</p>
        <HeroAllCleanPreview />
      </section>

      {/* RIGHT cell — faint cost-panel placeholder showing the saved amount */}
      <aside
        aria-label="Cost panel placeholder"
        className="flex flex-col items-end justify-center gap-2 text-right"
      >
        <span className="text-[10px] uppercase tracking-widest text-emerald-300/70">
          Saved this quarter
        </span>
        <p
          className="font-black text-emerald-400/85 tabular-nums leading-none"
          style={{ fontSize: "clamp(48px, 6vw, 72px)" }}
        >
          ${savedThisQuarter.toLocaleString()}
        </p>
        <p className="text-xs italic text-emerald-300/60">no shipped waste this quarter</p>
      </aside>
    </article>
  );
}
