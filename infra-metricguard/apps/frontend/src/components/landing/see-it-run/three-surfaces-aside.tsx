'use client';
import { useSeeItRunPhase } from './see-it-run-phase-context';

const SURFACES = [
  { id: 'local', label: 'Local terminal', activeFrom: 1, activeUntil: 4 },
  { id: 'upload', label: 'SARIF upload', activeFrom: 5, activeUntil: 5 },
  { id: 'dashboard', label: 'Dashboard', activeFrom: 5, activeUntil: 99 },
] as const;

export function ThreeSurfacesAside() {
  const phase = useSeeItRunPhase();
  return (
    <ul className="space-y-2">
      {SURFACES.map((s) => {
        const active = phase >= s.activeFrom && phase <= s.activeUntil;
        return (
          <li
            key={s.id}
            data-testid={`surface-${s.id}`}
            data-active={active}
            className={`rounded-md border px-3 py-2 text-sm transition-colors ${active ? 'border-cyan-400/50 bg-cyan-400/10 text-foreground' : 'border-white/10 text-muted-foreground'}`}
          >
            {s.label}
          </li>
        );
      })}
    </ul>
  );
}
