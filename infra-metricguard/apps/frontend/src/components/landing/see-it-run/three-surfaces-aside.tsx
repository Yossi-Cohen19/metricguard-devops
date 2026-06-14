'use client';
import { useSeeItRunPhase } from './see-it-run-phase-context';

const SURFACES = [
  {
    id: 'local',
    label: 'Local terminal',
    detail: 'Findings, grade, and blast radius print to your TTY.',
    activeFrom: 1,
    activeUntil: 4,
  },
  {
    id: 'upload',
    label: 'SARIF upload',
    // license-tier framing per spec §3.3 + source-privacy per spec §3.4
    detail: 'Licensed upload (Credits or Enterprise): findings + evidence only, never source.',
    activeFrom: 5,
    activeUntil: 5,
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    detail: 'Team-routed with owner attribution and trend.',
    activeFrom: 5,
    activeUntil: 99,
  },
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
            className={`rounded-md border px-3 py-3 transition-colors ${active ? 'border-cyan-400/50 bg-cyan-400/10 text-foreground' : 'border-white/10 text-muted-foreground'}`}
          >
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {s.label}
            </p>
            <p className="mt-1 text-xs leading-relaxed">
              {s.detail}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
