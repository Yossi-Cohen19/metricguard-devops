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
    <div
      data-hero-variant="all-clean"
      className="relative w-full min-h-[400px] flex flex-col items-center justify-center gap-3 rounded-2xl border border-emerald-900/60 bg-gradient-to-br from-emerald-950/40 to-neutral-950 p-6"
    >
      <ShieldCheck className="h-12 w-12 text-emerald-400" aria-hidden="true" />
      <h2 className="text-xl font-bold text-emerald-300">No high-risk findings.</h2>
      <p className="text-sm text-neutral-400">Last scan: {lastScanRelative}</p>
      <p className="mt-4 text-2xl font-black text-emerald-400 tabular-nums">
        Saved this quarter: ${savedThisQuarter.toLocaleString()}
      </p>
      <HeroAllCleanPreview />
    </div>
  );
}
