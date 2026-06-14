'use client';
import { useLayoutEffect, useState, type RefObject } from 'react';
import { useXrayPhase } from './xray-trace-context';

const VISIBLE_PHASES = new Set(['pulse_source', 'pulse_param', 'pulse_sink']);

interface XrayTraceConnectorProps {
  sourceRef: RefObject<HTMLElement | null>;
  sinkRef: RefObject<HTMLElement | null>;
}

interface Geometry {
  x1: number; y1: number;
  x2: number; y2: number;
}

export function XrayTraceConnector({ sourceRef, sinkRef }: XrayTraceConnectorProps) {
  const phase = useXrayPhase();
  const [geom, setGeom] = useState<Geometry | null>(null);

  useLayoutEffect(() => {
    if (!sourceRef.current || !sinkRef.current) {
      setGeom(null);
      return;
    }
    const a = sourceRef.current.getBoundingClientRect();
    const b = sinkRef.current.getBoundingClientRect();
    setGeom({
      x1: a.right,
      y1: a.top + a.height / 2,
      x2: b.left,
      y2: b.top + b.height / 2,
    });
  }, [sourceRef, sinkRef, phase]);

  if (!sourceRef.current || !sinkRef.current) return null;
  if (!VISIBLE_PHASES.has(phase)) return null;
  if (!geom) return null;

  const progress =
    phase === 'pulse_source' ? 0.15 : phase === 'pulse_param' ? 0.55 : 0.95;
  const cx = geom.x1 + (geom.x2 - geom.x1) * progress;
  const cy = geom.y1 + (geom.y2 - geom.y1) * progress;

  return (
    <svg
      data-testid="xray-trace-connector"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-30"
      style={{ width: '100vw', height: '100vh' }}
    >
      <line
        x1={geom.x1} y1={geom.y1} x2={geom.x2} y2={geom.y2}
        stroke="rgba(220, 38, 38, 0.35)"
        strokeWidth={1}
        strokeDasharray="4 4"
      />
      <circle cx={cx} cy={cy} r={4} fill="rgb(239, 68, 68)" />
    </svg>
  );
}
