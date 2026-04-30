export default function SettingsLoading() {
  return (
    <div className="space-y-8 animate-pulse">
      <div>
        <div className="h-7 w-24 rounded bg-muted mb-2" />
        <div className="h-4 w-64 rounded bg-muted" />
      </div>
      {[1, 2, 3].map((i) => (
        <div key={i} className="rounded-xl border border-border bg-card p-6 space-y-3">
          <div className="h-5 w-40 rounded bg-muted" />
          <div className="h-4 w-72 rounded bg-muted" />
          <div className="h-10 w-full rounded bg-muted mt-4" />
        </div>
      ))}
    </div>
  );
}
