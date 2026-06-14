import { ENGINE_LAYERS } from './see-it-run-data';

export function ActiveEnginesPanel({ revealed }: { revealed: boolean }) {
  return (
    <div
      className={`rounded-lg border border-cyan-400/40 bg-[#0a0e14] p-3 font-mono text-[11px] transition-opacity duration-500 ${revealed ? 'opacity-100' : 'opacity-0'}`}
    >
      <div className="mb-2 text-xs font-bold text-cyan-300">Active Engines</div>
      {ENGINE_LAYERS.map((layer) => (
        <div key={layer.name} className="mb-2">
          <div className="text-cyan-400/80">── {layer.name}</div>
          {layer.engines.map((e) => (
            <div key={e.name} className="ml-3">
              <span className="text-emerald-400">●</span>{' '}
              <span className="font-bold text-foreground">{e.name}</span>
              <div className="ml-4 text-muted-foreground">{e.desc}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
