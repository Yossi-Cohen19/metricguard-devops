import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Gauge,
  GitBranch,
  Server,
  ShieldCheck,
} from "lucide-react";

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function CleanMetric({
  label,
  value,
  helper,
  tone = "text-neutral-100",
}: {
  label: string;
  value: string;
  helper: string;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2">
      <p className="font-mono text-[10px] uppercase tracking-widest text-neutral-500">
        {label}
      </p>
      <p className={`mt-1 text-lg font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="mt-0.5 text-xs text-neutral-500">{helper}</p>
    </div>
  );
}

function SceneNode({
  className,
  icon: Icon,
  label,
  value,
}: {
  className: string;
  icon: typeof ShieldCheck;
  label: string;
  value: string;
}) {
  return (
    <div
      className={`mg-clean-node-float absolute flex min-w-[132px] items-center gap-3 rounded-xl border border-white/10 bg-neutral-950/80 px-3 py-2 shadow-2xl shadow-black/40 backdrop-blur ${className}`}
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-emerald-400/30 bg-emerald-400/10 text-emerald-300">
        <Icon aria-hidden="true" className="h-4 w-4" />
      </span>
      <span>
        <span className="block font-mono text-[10px] uppercase tracking-widest text-neutral-500">
          {label}
        </span>
        <span className="block text-sm font-semibold text-neutral-100">{value}</span>
      </span>
    </div>
  );
}

function CleanTelemetryScene({
  totalScans,
  policyPassRate,
}: {
  totalScans: number;
  policyPassRate: number;
}) {
  const hasPolicyEvidence = policyPassRate > 0;
  return (
    <div
      data-testid="hero-clean-telemetry-scene"
      aria-hidden="true"
      className="relative min-h-[280px] overflow-hidden rounded-xl border border-white/10 bg-neutral-950/55"
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(52,211,153,0.16),transparent_34%),radial-gradient(circle_at_82%_78%,rgba(59,130,246,0.12),transparent_32%)]" />
      <div className="mg-clean-depth-grid absolute left-1/2 top-[54%] h-[260px] w-[620px] -translate-x-1/2 -translate-y-1/2 rounded-[28px] border border-emerald-400/10 bg-[linear-gradient(rgba(16,185,129,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(59,130,246,0.08)_1px,transparent_1px)] bg-[size:32px_32px]" />

      <svg
        viewBox="0 0 640 360"
        className="absolute inset-0 h-full w-full"
        role="presentation"
      >
        <path
          className="mg-clean-flow-line"
          d="M112 252 C 182 194, 224 163, 316 164 S 468 168, 536 105"
          fill="none"
          stroke="rgba(52,211,153,0.72)"
          strokeWidth="2"
        />
        <path
          className="mg-clean-flow-line mg-clean-flow-line-delay"
          d="M122 264 C 218 292, 292 280, 360 235 S 476 184, 548 228"
          fill="none"
          stroke="rgba(96,165,250,0.5)"
          strokeWidth="2"
        />
        <path
          d="M316 164 L360 235"
          fill="none"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth="1"
        />
      </svg>

      <span className="mg-clean-signal-pulse absolute left-[16%] top-[69%]" />
      <span className="mg-clean-signal-pulse mg-clean-signal-pulse-delay absolute left-[48%] top-[43%]" />
      <span className="mg-clean-signal-pulse mg-clean-signal-pulse-late absolute left-[82%] top-[26%]" />

      <SceneNode
        className="left-[6%] top-[62%]"
        icon={GitBranch}
        label="Source"
        value={`${totalScans.toLocaleString()} scans`}
      />
      <SceneNode
        className="left-[39%] top-[37%]"
        icon={ShieldCheck}
        label="Gate"
        value={hasPolicyEvidence ? `${formatPercent(policyPassRate)} pass` : "Not armed"}
      />
      <SceneNode
        className="right-[7%] top-[18%]"
        icon={Server}
        label="Sinks"
        value="Guarded"
      />
      <SceneNode
        className="right-[8%] bottom-[18%]"
        icon={Activity}
        label="Runtime"
        value="Quiet"
      />

      <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between rounded-full border border-white/10 bg-black/30 px-3 py-2 backdrop-blur">
        <span className="inline-flex items-center gap-2 text-xs text-neutral-400">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
          Source-to-sink monitor clear
        </span>
        <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-300">
          Evidence ready
        </span>
      </div>
    </div>
  );
}

export function HeroAllClean({
  savedThisQuarter,
  lastScanRelative,
  totalScans = 0,
  resolvedFindings = 0,
  policyPassRate = 1,
}: {
  savedThisQuarter: number;
  lastScanRelative: string;
  totalScans?: number;
  resolvedFindings?: number;
  policyPassRate?: number;
}) {
  const normalizedPassRate = Number.isFinite(policyPassRate) ? policyPassRate : 1;
  const hasPolicyEvidence = normalizedPassRate > 0;
  return (
    <article
      data-hero-variant="all-clean"
      data-testid="hero-region"
      aria-label="No high-risk findings hero"
      className="relative isolate grid w-full min-h-[240px] sm:min-h-[400px] grid-cols-1 gap-6 overflow-hidden rounded-2xl border border-emerald-400/25 bg-neutral-950 p-5 shadow-2xl shadow-emerald-950/20 lg:grid-cols-[1fr_1.08fr] md:p-7"
    >
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_20%_15%,rgba(16,185,129,0.22),transparent_30%),radial-gradient(circle_at_78%_18%,rgba(59,130,246,0.14),transparent_28%),linear-gradient(135deg,rgba(15,23,42,0.78),rgba(2,6,23,0.96))]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-px bg-gradient-to-r from-transparent via-emerald-300/60 to-transparent" />

      <section aria-label="Clean scan posture" className="flex min-w-0 flex-col justify-between gap-6">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 font-mono text-[10px] uppercase tracking-widest text-emerald-200">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Clean scan posture
          </div>
          <h2 className="mt-5 max-w-xl text-3xl font-semibold leading-tight text-neutral-50 md:text-4xl">
            No active cardinality debt in uploaded scans.
          </h2>
          <p className="mt-3 max-w-lg text-sm leading-6 text-neutral-400">
            Last scan: {lastScanRelative}. MetricGuard is keeping the current scan set
            free of high-cost source-to-sink labels.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <CleanMetric
            label="Active waste"
            value="$0"
            helper="0 open findings"
            tone="text-emerald-300"
          />
          <CleanMetric
            label="Saved quarter"
            value={`$${savedThisQuarter.toLocaleString()}`}
            helper={`${resolvedFindings.toLocaleString()} resolved`}
            tone="text-emerald-300"
          />
          <CleanMetric
            label="Policy gate"
            value={hasPolicyEvidence ? formatPercent(normalizedPassRate) : "Not armed"}
            helper={hasPolicyEvidence ? "latest checks" : "no policy results"}
            tone={hasPolicyEvidence && normalizedPassRate >= 0.8 ? "text-emerald-300" : "text-amber-300"}
          />
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/findings"
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-4 py-2 text-sm font-medium text-emerald-100 transition hover:border-emerald-300/50 hover:bg-emerald-400/15"
          >
            Review findings state
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/policies"
            className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.035] px-4 py-2 text-sm font-medium text-neutral-200 transition hover:border-white/20 hover:bg-white/[0.06]"
          >
            Policy gate
            <Gauge className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      <aside aria-label="Clean source-to-sink scene" className="min-w-0">
        <CleanTelemetryScene totalScans={totalScans} policyPassRate={normalizedPassRate} />
      </aside>
    </article>
  );
}
