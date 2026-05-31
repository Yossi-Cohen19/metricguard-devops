export const CANVA_PRESETS = {
  square: { type: 'preset', name: 'square_post' } as const,
  link:   { type: 'preset', name: 'doc' } as const,
  story:  { type: 'preset', name: 'instagram_story' } as const,
};

export type SizeKey = keyof typeof CANVA_PRESETS;

export interface FindingCardInput {
  ruleId: string;
  title: string;
  monthlySavings: number;
  rank: number;
  totalCount: number;
  snippet: string;
  dangerousVar: string;
  demoMode: boolean;
}

export interface CanvaTextElement { type: 'text'; text: string; x: number; y: number; width: number; font_size: number; color?: string }
export interface CanvaImageElement { type: 'image'; asset_id: string; x: number; y: number; width: number; height: number }
export type CanvaElement = CanvaTextElement | CanvaImageElement;

export interface ShareCardPayload {
  design_type: { type: 'preset'; name: string };
  title: string;
  asset_id: string;
  elements: CanvaElement[];
}

function fmtUsd(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

export function buildShareCardPayload(args: { finding: FindingCardInput; assetId: string; size: SizeKey }): ShareCardPayload {
  const { finding, assetId, size } = args;
  const elements: CanvaElement[] = [
    { type: 'image', asset_id: assetId, x: 0, y: 0, width: 1080, height: 1080 },
    { type: 'text', text: `${fmtUsd(finding.monthlySavings)}/mo`, x: 64, y: 720, width: 600, font_size: 96, color: '#FF3B30' },
    { type: 'text', text: finding.ruleId, x: 720, y: 56, width: 300, font_size: 28 },
    { type: 'text', text: `#${finding.rank} of ${finding.totalCount}`, x: 720, y: 96, width: 300, font_size: 20 },
    { type: 'text', text: 'metricguard.io', x: 64, y: 1020, width: 400, font_size: 18 },
  ];
  if (finding.demoMode) {
    elements.push({ type: 'text', text: 'Demo Data', x: 880, y: 1020, width: 200, font_size: 18, color: '#888888' });
  }
  return {
    design_type: CANVA_PRESETS[size],
    title: `MetricGuard · ${finding.ruleId} · ${fmtUsd(finding.monthlySavings)}/mo`,
    asset_id: assetId,
    elements,
  };
}

export interface WasterRow { rank: number; ruleId: string; title: string; monthlySavings: number }
export interface DeckInput {
  orgName: string;
  dateLabel: string;
  finopsDebtMonthly: number;
  riskGrade: 'A' | 'B' | 'C' | 'D' | 'F';
  monthOverMonthDelta: number; // percent, signed
  topWasters: WasterRow[];
  seedAssetIds: { cover: string; headline: string; wasters: string };
  demoMode: boolean;
}

export interface DeckPayload {
  design_type: { type: 'preset'; name: 'presentation' };
  title: string;
  pages: { elements: CanvaElement[] }[];
}

export function buildDeckPayload(d: DeckInput): DeckPayload {
  const arrow = d.monthOverMonthDelta >= 0 ? '↑' : '↓';
  const cover: CanvaElement[] = [
    { type: 'image', asset_id: d.seedAssetIds.cover, x: 0, y: 0, width: 1920, height: 1080 },
    { type: 'text', text: 'FinOps Posture Report', x: 96, y: 720, width: 1600, font_size: 64 },
    { type: 'text', text: `${d.orgName} · ${d.dateLabel}`, x: 96, y: 820, width: 1600, font_size: 36 },
  ];
  const headline: CanvaElement[] = [
    { type: 'image', asset_id: d.seedAssetIds.headline, x: 0, y: 0, width: 1920, height: 1080 },
    { type: 'text', text: `FinOps Debt: ${fmtUsd(d.finopsDebtMonthly)}/mo`, x: 96, y: 360, width: 1700, font_size: 96, color: '#FF3B30' },
    { type: 'text', text: `Risk grade: ${d.riskGrade}   ${arrow} ${Math.abs(d.monthOverMonthDelta).toFixed(1)}% MoM`, x: 96, y: 540, width: 1700, font_size: 40 },
  ];
  const wastersElems: CanvaElement[] = [
    { type: 'image', asset_id: d.seedAssetIds.wasters, x: 0, y: 0, width: 1920, height: 1080 },
    { type: 'text', text: 'Top wasters', x: 96, y: 96, width: 1700, font_size: 56 },
  ];
  d.topWasters.slice(0, 5).forEach((w, i) => {
    wastersElems.push({
      type: 'text',
      text: `#${w.rank}  ${w.ruleId}  ${w.title}  —  ${fmtUsd(w.monthlySavings)}/mo`,
      x: 96, y: 220 + i * 110, width: 1700, font_size: 36,
    });
  });
  if (d.demoMode) {
    cover.push({ type: 'text', text: 'Demo Data', x: 1700, y: 1020, width: 200, font_size: 24, color: '#888888' });
  }
  return {
    design_type: { type: 'preset', name: 'presentation' },
    title: `MetricGuard FinOps Posture · ${d.orgName} · ${d.dateLabel}`,
    pages: [{ elements: cover }, { elements: headline }, { elements: wastersElems }],
  };
}
