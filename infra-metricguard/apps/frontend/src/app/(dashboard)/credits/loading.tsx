export default function CreditsLoading() {
  return (
    <div className="max-w-3xl mx-auto py-8 px-4 space-y-8 animate-pulse">
      {/* Balance card skeleton */}
      <div className="rounded-xl border border-border bg-card p-6">
        <div className="h-4 w-28 rounded bg-muted mb-4" />
        <div className="flex gap-8">
          <div>
            <div className="h-10 w-16 rounded bg-muted mb-2" />
            <div className="h-3 w-16 rounded bg-muted" />
          </div>
        </div>
      </div>
      {/* Bundle grid skeleton */}
      <div>
        <div className="h-5 w-24 rounded bg-muted mb-4" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-border bg-card p-6 space-y-3">
              <div className="h-4 w-20 rounded bg-muted" />
              <div className="h-8 w-16 rounded bg-muted" />
              <div className="h-3 w-24 rounded bg-muted" />
              <div className="h-9 w-full rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
