type Row = { key: string; value: string; explain: string };

const ROWS: Row[] = [
  { key: 'fail_on_severity', value: 'high',
    explain: 'Exit non-zero when any finding at or above this severity is present. Use `low` to gate every finding, `critical` for the strictest production gate.' },
  { key: 'monitored_functions', value: '[labels, with_label_values]',
    explain: 'Extra metric-sink call names the DFA tracks beyond the built-in 80-call list. Use for internal wrapper APIs.' },
  { key: 'ignored_paths', value: '[**/node_modules/**, **/vendor/**]',
    explain: 'Glob-globbed paths skipped entirely. Honors .metricguardignore syntax. Vendored code is excluded by default.' },
  { key: 'baseline_file', value: 'metricguard-baseline.json',
    explain: 'Fingerprint snapshot of accepted findings. Reruns hide anything already in the file; only new findings count toward fail_on_severity.' },
  { key: 'extend_ignored_dirs', value: '[third_party]',
    explain: 'Directory names appended to the built-in ignore set without overriding it. Safer than redefining ignored_paths.' },
  { key: 'edition.rich_output', value: 'true',
    explain: 'Enterprise license required. Enables FinOps cost columns + the Signal-Quality TD/NR/NOISE renderer in console + SARIF.' },
];

export function ConfigYamlExplainer() {
  return (
    <div className='rounded-xl border border-border/50 bg-[#0a0e14]'>
      <div className='border-b border-border/40 px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-muted-foreground/70'>
        metricguard.yml — hover a key for details
      </div>
      <div className='m-0 p-4 font-mono text-xs leading-6 text-muted-foreground'>
        {ROWS.map((r) => (
          <details key={r.key} className='group block cursor-help'>
            <summary className='list-none marker:hidden'>
              <span className='text-primary group-hover:underline decoration-dotted underline-offset-4'>{r.key}</span>
              <span className='text-muted-foreground/80'>: {r.value}</span>
            </summary>
            {/* Mobile: collapsible <details> reveals the explain text on tap. */}
            <span className='mt-1 mb-2 block max-w-prose rounded-md border-l-2 border-primary/40 bg-card/40 px-3 py-1.5 text-[11px] not-italic text-muted-foreground lg:hidden'>
              {r.explain}
            </span>
            {/* Desktop (lg+): hidden by default, revealed on hover via group-hover opacity. */}
            <span className='mt-1 mb-2 hidden max-w-prose rounded-md border-l-2 border-primary/40 bg-card/40 px-3 py-1.5 text-[11px] not-italic text-muted-foreground lg:block lg:opacity-0 lg:transition-opacity lg:duration-200 group-hover:lg:opacity-100'>
              {r.explain}
            </span>
          </details>
        ))}
      </div>
    </div>
  );
}
