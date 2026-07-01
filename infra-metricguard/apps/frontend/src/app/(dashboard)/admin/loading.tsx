export default function AdminLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-live="polite">
      <p className="sr-only" role="status">
        Loading founder admin dashboard
      </p>
      <div className="flex items-center gap-3">
        <div className="h-6 w-6 rounded bg-muted" />
        <div>
          <div className="h-6 w-28 rounded bg-muted mb-1" />
          <div className="h-4 w-56 rounded bg-muted" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="rounded-xl border border-border bg-card p-6 space-y-2">
            <div className="h-4 w-32 rounded bg-muted" />
            <div className="h-8 w-20 rounded bg-muted" />
            <div className="h-3 w-24 rounded bg-muted" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-card p-6 space-y-3">
        <div className="h-5 w-48 rounded bg-muted" />
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-14 rounded bg-muted" />
        ))}
      </div>
    </div>
  );
}
