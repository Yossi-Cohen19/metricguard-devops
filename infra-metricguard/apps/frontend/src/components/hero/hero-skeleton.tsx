import { Skeleton } from "@/components/ui/skeleton";

export function HeroSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading hero finding"
      className="relative w-full min-h-[400px] grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-6 rounded-2xl border border-neutral-800 bg-neutral-950 p-6 overflow-hidden"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Skeleton className="h-2 w-2 rounded-full" />
          <Skeleton className="h-3 w-72" />
        </div>
        <div className="flex flex-col gap-2 mt-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton
              key={i}
              data-testid="hero-skel-code-line"
              className="h-4"
              style={{ width: `${60 + ((i * 13) % 35)}%` }}
            />
          ))}
        </div>
        <Skeleton className="h-6 w-64 mt-3" />
      </div>
      <div data-testid="hero-skel-cost" className="flex flex-col items-end gap-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-20 w-56" />
        <Skeleton className="h-3 w-48" />
        <Skeleton className="h-3 w-44" />
        <div className="flex gap-2 mt-4">
          <Skeleton className="h-9 w-32" />
          <Skeleton className="h-9 w-9" />
        </div>
      </div>
      <span className="sr-only">Loading hero finding…</span>
    </div>
  );
}
