import { FILE_DISCOVERY, SCAN } from './see-it-run-data';

export function FileDiscoveryPanel({ filled }: { filled: boolean }) {
  const shown = filled ? FILE_DISCOVERY : [];
  return (
    <div className="rounded-lg border border-cyan-400/40 bg-[#0a0e14] p-3 font-mono text-[11px]">
      <div className="mb-2 text-xs font-bold text-cyan-300">File Discovery</div>
      <div className="font-bold text-foreground">
        {SCAN.filesScanned.toLocaleString('en-US')} files{' '}
        <span className="text-muted-foreground">│ {SCAN.workers} workers</span>
      </div>
      <div className="mt-1">
        {shown.map((r) => (
          <div key={r.lang} className="flex items-center gap-2">
            <span>{r.icon}</span>
            <span className="font-bold text-foreground">{r.lang}</span>
            <span className="text-muted-foreground">{r.count.toLocaleString('en-US')}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 text-muted-foreground">
        {SCAN.scanTasks.toLocaleString('en-US')} scan tasks (Semgrep + Deep Scan)
      </div>
    </div>
  );
}
