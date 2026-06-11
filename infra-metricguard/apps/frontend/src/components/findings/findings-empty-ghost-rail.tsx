// Plan 4 Phase 3 C-6 / Task 7.3 — Bold-Editorial ghost-rail flourish.
//
// Three opacity-30 placeholder cards rendered above the EmptyState on the
// Findings page when the user has zero scans uploaded. They visually mirror
// the shape of the populated TopOfBacklogRail (3-card grid, mono ruleId,
// $/min eyebrow, dollar amount, fix-time estimate) so the user gets a
// concrete preview of what their first scan will reveal.
//
// aria-hidden because the cards carry no real information — purely
// decorative editorial flourish. AT users skip straight to the install
// CTA in EmptyState.
//
// Pure RSC — no client state, no use client.

export function FindingsEmptyGhostRail() {
  return (
    <section
      data-testid="findings-empty-ghost-rail"
      aria-hidden="true"
      className="grid grid-cols-1 gap-3 opacity-60 md:grid-cols-3"
    >
      {[0, 1, 2].map((i) => (
        <article
          key={i}
          data-testid="ghost-backlog-card"
          className="relative rounded-md border border-border bg-card p-4 pl-5"
          style={{ borderLeft: '2px solid var(--mg-danger)' }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <code className="font-mono text-xs font-medium text-muted-foreground">MG-RULE-???</code>
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">-- $/min</span>
          </div>
          <p className="mt-2 truncate text-sm font-medium text-muted-foreground">--</p>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">--</p>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-muted-foreground">--$/mo</span>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">~--m</span>
          </div>
        </article>
      ))}
    </section>
  );
}
