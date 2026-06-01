export default function CreditsLoading() {
  return (
    <div className="max-w-5xl mx-auto py-8 px-4 space-y-8">
      <div className="h-9 w-32 rounded bg-muted animate-pulse" />
      <div className="rounded-xl border border-border bg-card h-[224px] animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className="rounded-xl border border-border bg-card h-[200px] animate-pulse"
          />
        ))}
      </div>
      <div className="rounded-xl border border-border bg-card h-[124px] animate-pulse" />
      <div className="rounded-lg border border-border bg-card h-[320px] animate-pulse" />
    </div>
  );
}
